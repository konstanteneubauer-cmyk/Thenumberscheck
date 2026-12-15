-- Save company identity and its versioned setup together under the caller's RLS.
create function public.tnc_save_company_settings(
  p_company_id uuid, p_expected_updated_at timestamptz, p_expected_name text,
  p_name text, p_setup jsonb
) returns timestamptz
language plpgsql security invoker set search_path = ''
as $settings$
declare
  old_name text;
  revision timestamptz;
  existing boolean;
  configured boolean;
  planned integer := (p_setup->>'planned_branch_count')::integer;
begin
  if auth.uid() is null or not exists (
    select 1 from public.company_members cm where cm.company_id = p_company_id
      and cm.user_id = auth.uid() and cm.role = 'leitung'
  ) then
    raise exception 'Kein Zugriff' using errcode = '42501';
  end if;
  if p_name is null or length(btrim(p_name)) not between 2 and 120
     or planned is null or planned not between 1 and 10000
     or nullif(btrim(p_setup->>'industry'), '') is null
     or jsonb_typeof(p_setup->'use_regional_managers') is distinct from 'boolean'
     or jsonb_typeof(p_setup->'use_branch_managers') is distinct from 'boolean'
     or coalesce(jsonb_typeof(p_setup->'branch_drafts'),'') not in ('object','array') then
    raise exception 'Unternehmensdaten prüfen' using errcode = '22023';
  end if;

  select c.name into old_name from public.companies c where c.id = p_company_id for update;
  if not found or old_name is distinct from p_expected_name then
    raise exception 'Unternehmensname geändert' using errcode = '40001';
  end if;
  select s.updated_at into revision from public.company_setup s
    where s.company_id = p_company_id for update;
  existing := found;
  if existing is distinct from (p_expected_updated_at is not null)
    or revision is distinct from p_expected_updated_at then
    raise exception 'Einstellungen geändert' using errcode = '40001';
  end if;

  if old_name is distinct from btrim(p_name) then
    update public.companies set name = btrim(p_name) where id = p_company_id;
    if not found then raise exception 'Name nicht gespeichert' using errcode = '42501'; end if;
  end if;

  if existing then
    update public.company_setup s set
      industry = p_setup->>'industry',
      planned_branch_count = planned,
      use_regional_managers = (p_setup->>'use_regional_managers')::boolean,
      use_branch_managers = (p_setup->>'use_branch_managers')::boolean,
      branch_drafts = p_setup->'branch_drafts',
      current_step = case when not s.setup_completed then 2 else s.current_step end
    where s.company_id = p_company_id and s.updated_at = p_expected_updated_at
    returning updated_at into revision;
  else
    configured := exists(select 1 from public.branches b where b.company_id = p_company_id);
    insert into public.company_setup (
      company_id, industry, planned_branch_count, use_regional_managers, use_branch_managers,
      branch_drafts, current_step, setup_completed
    ) values (
      p_company_id, p_setup->>'industry', planned, (p_setup->>'use_regional_managers')::boolean,
      (p_setup->>'use_branch_managers')::boolean, p_setup->'branch_drafts',
      case when configured then 3 else 2 end, configured
    ) on conflict (company_id) do nothing returning updated_at into revision;
  end if;
  if revision is null then raise exception 'Einstellungen geändert' using errcode = '40001'; end if;
  return revision;
end;
$settings$;

revoke all on function public.tnc_save_company_settings(uuid,timestamptz,text,text,jsonb) from public, anon;
grant execute on function public.tnc_save_company_settings(uuid,timestamptz,text,text,jsonb) to authenticated;

-- Serialize changes to the same series with the check below. Key collisions only
-- serialize unrelated series. Bound the number of lock keys during bulk retention.
create function tnc_private.tnc_serialize_reading_change() returns trigger
language plpgsql security invoker set search_path = ''
as $series$
begin
  perform pg_advisory_xact_lock(164201, hashtext(
    old.branch_id::text || '/' || old.reading_type || '/' || coalesce(old.material_id::text, '')
  ) & 1023);
  if tg_op = 'DELETE' then return old; end if;
  return new;
end;
$series$;
revoke all on function tnc_private.tnc_serialize_reading_change() from public, anon, authenticated;
create trigger tnc_serialize_reading_change before update or delete on public.readings
for each row execute function tnc_private.tnc_serialize_reading_change();

create function public.tnc_insert_checked_reading(p_reading jsonb, p_previous jsonb)
returns uuid language plpgsql security invoker set search_path = ''
as $capture$
declare
  r public.readings%rowtype;
  prior public.readings%rowtype;
  has_prior boolean;
  cutoff timestamptz := (date_trunc('month', now() at time zone 'Europe/Berlin')
                          - interval '13 months') at time zone 'Europe/Berlin';
begin
  if auth.uid() is null then raise exception 'Kein Zugriff' using errcode = '42501'; end if;
  r.id := (p_reading->>'id')::uuid;
  r.branch_id := (p_reading->>'branch_id')::uuid;
  r.reading_type := p_reading->>'reading_type';
  r.material_id := (p_reading->>'material_id')::uuid;
  r.value := (p_reading->>'value')::numeric;
  r.unit := p_reading->>'unit';
  r.recorded_at := (p_reading->>'recorded_at')::timestamptz;
  r.note := p_reading->>'note';
  if r.id is null or r.branch_id is null or r.reading_type is null or r.unit is null
     or r.value is null or r.value not between 0 and 1000000000
     or r.recorded_at is null or r.recorded_at < cutoff
     or r.recorded_at > now() + interval '5 minutes' or length(r.note) > 2000 then
    raise exception 'Ablesung prüfen' using errcode = '22023';
  end if;

  perform pg_advisory_xact_lock(164201, hashtext(
    r.branch_id::text || '/' || r.reading_type || '/' || coalesce(r.material_id::text, '')
  ) & 1023);
  select * into prior from public.readings x where x.branch_id = r.branch_id
    and x.reading_type = r.reading_type and x.material_id is not distinct from r.material_id
    order by x.created_at desc nulls last, x.id desc limit 1;
  has_prior := found;
  if has_prior is distinct from (p_previous is not null and p_previous <> 'null'::jsonb)
    or (has_prior and (
      prior.id is distinct from (p_previous->>'id')::uuid or
      prior.value is distinct from (p_previous->>'value')::numeric or
      prior.unit is distinct from (p_previous->>'unit') or
      prior.recorded_at is distinct from (p_previous->>'recorded_at')::timestamptz
    )) then
    raise exception 'Letzter Stand geändert' using errcode = '40001';
  end if;

  insert into public.readings (id,branch_id,reading_type,material_id,value,unit,recorded_at,note)
    values (r.id,r.branch_id,r.reading_type,r.material_id,r.value,r.unit,r.recorded_at,r.note);
  return r.id;
end;
$capture$;
revoke all on function public.tnc_insert_checked_reading(jsonb,jsonb) from public, anon;
grant execute on function public.tnc_insert_checked_reading(jsonb,jsonb) to authenticated;
notify pgrst, 'reload schema';
