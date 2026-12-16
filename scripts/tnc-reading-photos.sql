-- TNC meter photos. Private rows are created in the SAME transaction as
-- the checked reading. No public object, signed URL or separate upload.
-- Leave older Storage paths and the no-photo RPC unchanged.
begin;

create table tnc_private.reading_photos (
  reading_id uuid primary key references public.readings(id) on delete cascade,
  jpeg bytea not null check (octet_length(jpeg) between 32 and 524288)
);

alter table tnc_private.reading_photos enable row level security;
revoke all on tnc_private.reading_photos from public, anon, authenticated;
grant select on tnc_private.reading_photos to authenticated;

-- The caller's existing readings RLS applies, including revoked access and
-- mandatory password changes. Expired opening balances never expose images,
-- even when the retention job has not yet run.
create policy reading_photos_visible on tnc_private.reading_photos
  for select to authenticated using (
    exists (
      select 1 from public.readings r
      where r.id = reading_photos.reading_id
        and r.photo_path = 'meter/' || r.id::text || '.jpg'
        and r.reading_type in ('strom', 'wasser')
        and r.recorded_at >= (date_trunc('month', now() at time zone 'Europe/Berlin')
                               - interval '13 months') at time zone 'Europe/Berlin'
    )
  );

-- The checked RPC only inserts a fixed set of fields. Pass the image through
-- a transaction-local setting tied to that single ID. Assign the marker BEFORE
-- insert, store bytes AFTER RLS has accepted the row, no UPDATE rights needed.
create function tnc_private.meter_photo_change()
returns trigger language plpgsql security definer set search_path = ''
as $$
declare
  payload text;
  image bytea;
begin
  if tg_op = 'UPDATE' then
    delete from tnc_private.reading_photos where reading_id = old.id;
    return new;
  end if;
  payload := current_setting('tnc.pending_meter_photo', true);
  if tg_when = 'BEFORE' then
    if new.photo_path like 'meter/%' then
      raise exception 'Reservierter Fotopfad' using errcode = '22023';
    end if;
    if left(payload, 37) = new.id::text || ':' then
      if new.reading_type not in ('strom', 'wasser') then
        raise exception 'Nur Zählerfotos sind zulässig' using errcode = '22023';
      end if;
      new.photo_path := 'meter/' || new.id::text || '.jpg';
    end if;
    return new;
  end if;
  if payload is null or left(payload, 37) <> new.id::text || ':'
     or octet_length(payload) > 37 + 699052 then
    raise exception 'Zählerfoto prüfen' using errcode = '22023';
  end if;
  image := decode(substr(payload, 38), 'base64');
  -- Require JPEG start, end, a baseline or progressive frame and a scan.
  if octet_length(image) not between 32 and 524288
     or substring(image from 1 for 3) <> '\xffd8ff'::bytea
     or substring(image from octet_length(image) - 1) <> '\xffd9'::bytea
     or (position('\xffc0'::bytea in image) = 0 and position('\xffc2'::bytea in image) = 0)
     or position('\xffda'::bytea in image) = 0 then
    raise exception 'Ungültiges JPEG oder größer als 512 KiB' using errcode = '22023';
  end if;
  insert into tnc_private.reading_photos(reading_id, jpeg) values (new.id, image);
  return new;
end
$$;
revoke all on function tnc_private.meter_photo_change() from public, anon, authenticated;

create trigger tnc_meter_photo_marker before insert on public.readings
  for each row execute function tnc_private.meter_photo_change();
create trigger tnc_meter_photo_save after insert on public.readings
  for each row when (new.photo_path like 'meter/%')
  execute function tnc_private.meter_photo_change();
-- Retention clears the photo_path of carried readings instead of deleting
-- the reading. All other expired and manually deleted rows use FK cascade.
create trigger tnc_meter_photo_expire after update of photo_path on public.readings
  for each row when (old.photo_path like 'meter/%' and old.photo_path is distinct from new.photo_path)
  execute function tnc_private.meter_photo_change();

create function public.tnc_insert_reading_with_photo(
  p_reading jsonb, p_previous jsonb, p_photo text
) returns uuid language plpgsql security invoker
set search_path = ''
as $$
declare
  new_id uuid := (p_reading->>'id')::uuid;
  previous_photo text := coalesce(current_setting('tnc.pending_meter_photo', true), '');
begin
  if new_id is null or p_photo is null or octet_length(p_photo) not between 44 and 699052
     or (p_reading->>'reading_type') not in ('strom', 'wasser') then
    raise exception 'Zählerfoto prüfen' using errcode = '22023';
  end if;
  -- Restore immediately after the checked write. A raised exception instead
  -- rolls back the transaction-local setting along with the reading.
  perform set_config('tnc.pending_meter_photo', new_id::text || ':' || p_photo, true);
  new_id := public.tnc_insert_checked_reading(p_reading, p_previous);
  perform set_config('tnc.pending_meter_photo', previous_photo, true);
  if not exists (
    select 1 from tnc_private.reading_photos p where p.reading_id = new_id
  ) then
    raise exception 'Zählerfoto nicht gespeichert' using errcode = '22023';
  end if;
  return new_id;
end
$$;

create function public.tnc_reading_photo(p_id uuid)
returns text language sql stable security invoker set search_path = ''
as $$
  select replace(encode(p.jpeg, 'base64'), E'\n', '')
  from tnc_private.reading_photos p where p.reading_id = p_id
$$;

revoke all on function public.tnc_insert_reading_with_photo(jsonb, jsonb, text) from public, anon;
revoke all on function public.tnc_reading_photo(uuid) from public, anon;
grant execute on function public.tnc_insert_reading_with_photo(jsonb, jsonb, text) to authenticated;
grant execute on function public.tnc_reading_photo(uuid) to authenticated;

-- Exact existing reader checks and page size. Return just a path, never bytes.
CREATE OR REPLACE FUNCTION tnc_private.tnc_reader_workspace()
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_count integer;
  v_company_id uuid;
  v_company_name text;
  v_branch_id uuid;
  v_branch_name text;
  v_branch_city text;
  v_must_change boolean;
  v_alias text;
BEGIN
  SELECT count(*) INTO v_count
  FROM public.branch_members bm
  JOIN public.company_members cm ON cm.user_id = bm.user_id AND cm.role = 'filialleiter'
  JOIN public.branches b ON b.id = bm.branch_id AND b.company_id = cm.company_id
  WHERE bm.user_id = auth.uid() AND bm.active = true;

  IF v_count = 0 THEN
    RAISE EXCEPTION 'reader access revoked' USING ERRCODE = '42501';
  ELSIF v_count > 1 THEN
    RAISE EXCEPTION 'reader assignment ambiguous';
  END IF;

  SELECT cm.company_id, c.name, b.id, b.name, b.city, bm.must_change_password, a.alias
  INTO v_company_id, v_company_name, v_branch_id, v_branch_name, v_branch_city, v_must_change, v_alias
  FROM public.branch_members bm
  JOIN public.company_members cm ON cm.user_id = bm.user_id AND cm.role = 'filialleiter'
  JOIN public.branches b ON b.id = bm.branch_id AND b.company_id = cm.company_id
  JOIN public.companies c ON c.id = cm.company_id
  LEFT JOIN tnc_private.login_aliases a ON a.user_id = bm.user_id
  WHERE bm.user_id = auth.uid() AND bm.active = true
  LIMIT 1;

  IF v_must_change THEN
    RETURN jsonb_build_object(
      'company', jsonb_build_object('id', v_company_id, 'name', v_company_name),
      'branch', jsonb_build_object('id', v_branch_id, 'name', v_branch_name, 'city', v_branch_city),
      'alias', v_alias, 'must_change_password', true, 'materials', '[]'::jsonb, 'readings', '[]'::jsonb
    );
  END IF;

  RETURN jsonb_build_object(
    'company', jsonb_build_object('id', v_company_id, 'name', v_company_name),
    'branch', jsonb_build_object('id', v_branch_id, 'name', v_branch_name, 'city', v_branch_city),
    'alias', v_alias,
    'must_change_password', false,
    'materials', (
      SELECT coalesce(jsonb_agg(jsonb_build_object('id', m.id, 'name', m.name, 'unit', m.unit) ORDER BY m.name, m.id), '[]'::jsonb)
      FROM public.materials m WHERE m.company_id = v_company_id AND m.active = true
    ),
    'readings', (
      SELECT coalesce(jsonb_agg(jsonb_build_object(
        'id', r.id, 'reading_type', r.reading_type, 'value', r.value, 'unit', r.unit,
        'recorded_at', r.recorded_at, 'note', r.note, 'photo_path', r.photo_path, 'material_name', m.name
      ) ORDER BY r.recorded_at DESC, r.id), '[]'::jsonb)
      FROM (SELECT * FROM public.readings WHERE branch_id = v_branch_id ORDER BY recorded_at DESC, id LIMIT 200) r
      LEFT JOIN public.materials m ON m.id = r.material_id
    )
  );
END;
$function$;

notify pgrst, 'reload schema';
commit;
