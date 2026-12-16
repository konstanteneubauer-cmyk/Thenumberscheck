-- Isolated PostgreSQL fixture only. Start a transaction with
-- SET LOCAL tnc.test_database = 'empty-fixture' and ROLLBACK afterwards.
-- Requires the TNC fixture (auth.uid via fake.uid) and both checked/photo RPCs.
do $$
begin
  if current_setting('tnc.test_database', true) is distinct from 'empty-fixture'
     or exists (select from public.companies) then
    raise exception 'An empty test database is required';
  end if;
end
$$;

create table public.company_members (user_id uuid, company_id uuid, role text);
create table public.branch_members (user_id uuid, branch_id uuid, active boolean, must_change_password boolean);
create table tnc_private.login_aliases (user_id uuid, alias text);
insert into public.companies (id, name) values ('11111111-1111-4111-8111-000000000001', 'Fototest');
insert into public.branches (id, company_id, name) values
  ('11111111-1111-4111-8111-000000000002', '11111111-1111-4111-8111-000000000001', 'West');
insert into public.company_members values
  ('11111111-1111-4111-8111-000000000003', '11111111-1111-4111-8111-000000000001', 'filialleiter');
insert into public.branch_members values
  ('11111111-1111-4111-8111-000000000003', '11111111-1111-4111-8111-000000000002', true, false);

grant usage on schema auth to authenticated;
grant select on public.branch_members to authenticated;
grant insert, select on public.readings to authenticated;
alter table public.readings enable row level security;
create policy fixture_readings on public.readings to authenticated
  using (exists (select 1 from public.branch_members b where b.user_id = auth.uid()
                 and b.branch_id = readings.branch_id and b.active and not b.must_change_password));

set local fake.uid = '11111111-1111-4111-8111-000000000003';
set local role authenticated;
do $$
declare
  -- 3x3 JPEG.
  photo text := '/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8UHRofHh0aHBwgJC4nICIsIxwcKDcpLDAxNDQ0Hyc5PTgyPC4zNDL/2wBDAQkJCQwLDBgNDRgyIRwhMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjL/wAARCAADAAMDASIAAhEBAxEB/8QAFQABAQAAAAAAAAAAAAAAAAAAAAb/xAAUEAEAAAAAAAAAAAAAAAAAAAAA/8QAFQEBAQAAAAAAAAAAAAAAAAAABQb/xAAUEQEAAAAAAAAAAAAAAAAAAAAA/9oADAMBAAIRAxEAPwC/AQRV/9k=';
  reading uuid := '11111111-1111-4111-8111-000000000004';
  data jsonb := jsonb_build_object('id', reading, 'branch_id','11111111-1111-4111-8111-000000000002',
    'reading_type','strom', 'unit','kWh', 'value',123, 'recorded_at', now(), 'photo_path','override');
  invalid text;
  image bytea := decode(photo, 'base64');
  padded text;
begin
  foreach invalid in array array[null::text, '', repeat('a',100), repeat('a',699053),
                                    repeat('!',64), left(photo, length(photo)-4)] loop
    begin
      perform public.tnc_insert_reading_with_photo(data, null, invalid);
      raise exception 'Invalid photo accepted';
    exception when invalid_parameter_value then null;
    end;
  end loop;
  begin
    perform public.tnc_insert_reading_with_photo(data || '{"reading_type":"betriebsmittel"}',null,photo);
    raise exception 'Material photo accepted';
  exception when invalid_parameter_value then null;
  end;
  if exists (select 1 from public.readings) then raise exception 'Partial insert'; end if;
  if public.tnc_insert_reading_with_photo(data,null,photo) is distinct from reading then
    raise exception 'Incorrect reading ID';
  end if;
  if public.tnc_reading_photo(reading) is distinct from photo then
    raise exception 'Photo round trip failed';
  end if;
  if coalesce(current_setting('tnc.pending_meter_photo',true),'') <> '' then
    raise exception 'Photo escaped RPC scope';
  end if;
  if tnc_private.tnc_reader_workspace()#>>'{readings,0,photo_path}'
     is distinct from 'meter/' || reading::text || '.jpg' then
    raise exception 'Reader history photo marker missing';
  end if;
  begin
    perform public.tnc_insert_reading_with_photo(data || jsonb_build_object('id',gen_random_uuid()),null,photo);
    raise exception 'Duplicate accepted';
  exception when unique_violation then null;
  end;
  begin
    perform public.tnc_insert_reading_with_photo(data || jsonb_build_object('id',gen_random_uuid(),
      'recorded_at', now()+interval '1 second'),null,photo);
    raise exception 'Stale neighboring reading accepted';
  exception when serialization_failure then null;
  end;
  perform public.tnc_insert_checked_reading(data || jsonb_build_object('id',gen_random_uuid(),
       'recorded_at', now()+interval '1 second'),data);
  if exists (select from public.readings where id<>reading and photo_path is not null) then
    raise exception 'Photo leaked into ordinary reading';
  end if;
  -- 512 KiB and 512 KiB + 1 have the same encoded length.
  data := data || '{"reading_type":"wasser","unit":"m³","id":"11111111-1111-4111-8111-000000000005"}';
  for bytes in reverse 524289..524288 loop
    padded := replace(encode(overlay(image placing decode(repeat('00',bytes-octet_length(image)),'hex')
      from octet_length(image)-1 for 0),'base64'),chr(10),'');
    begin
      perform public.tnc_insert_reading_with_photo(data,null,padded);
      if bytes > 524288 then raise exception 'Oversized image accepted'; end if;
    exception when invalid_parameter_value then
      if bytes <= 524288 then raise; end if;
    end;
  end loop;
end
$$;

reset role;
update public.branch_members set active = false;
set local role authenticated;
do $$
begin
  if public.tnc_reading_photo('11111111-1111-4111-8111-000000000004') is not null then
    raise exception 'Revoked reader still received photo';
  end if;
end
$$;

reset role;
update public.branch_members set active = true;
update public.readings set recorded_at = now() - interval '14 months' where reading_type = 'strom';
set local role authenticated;
do $$
begin
  if public.tnc_reading_photo('11111111-1111-4111-8111-000000000004') is not null then
    raise exception 'Expired photo still visible';
  end if;
end
$$;
reset role;
update public.readings set photo_path = null where reading_type = 'strom';
delete from public.readings where reading_type = 'wasser';
do $$
begin
  if exists (select 1 from tnc_private.reading_photos) then raise exception 'Orphan photo'; end if;
end
$$;
