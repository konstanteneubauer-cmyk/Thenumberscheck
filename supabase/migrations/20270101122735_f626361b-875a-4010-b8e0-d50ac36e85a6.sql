-- One display name per person and company. Login aliases, accounts, roles,
-- readings and saved job snapshots are never touched by a rename.
set local lock_timeout = '3s';

create table tnc_private.reader_names (
  company_id uuid not null,
  user_id uuid not null,
  full_name text not null check (length(btrim(full_name)) between 1 and 120),
  primary key (company_id, user_id),
  foreign key (company_id, user_id)
    references public.company_members(company_id, user_id) on delete cascade
);
alter table tnc_private.reader_names enable row level security;
revoke all on tnc_private.reader_names from public, anon, authenticated, service_role;

-- Keep names of people who are already linked. Creates no person and no access.
insert into tnc_private.reader_names (company_id, user_id, full_name)
select s.company_id, s.reader_id, btrim(s.full_name)
from tnc_private.job_staff s
join public.company_members cm
  on cm.company_id = s.company_id and cm.user_id = s.reader_id and cm.role = 'filialleiter'
where not s.archived and length(btrim(s.full_name)) between 1 and 120;

create trigger tnc_refresh_reader_name after insert or update or delete on tnc_private.reader_names
  for each row execute function tnc_private.notify_company_change('direct');

-- Internal only: the linked active person wins, then the saved name, then the
-- first two alias parts. Callers check access before using this helper.
create function tnc_private.reader_display_name(p_company_id uuid, p_user_id uuid)
returns text language sql stable set search_path = '' as $$
  select coalesce(
    (select s.full_name from tnc_private.job_staff s
      where s.company_id = p_company_id and s.reader_id = p_user_id and not s.archived),
    (select n.full_name from tnc_private.reader_names n
      where n.company_id = p_company_id and n.user_id = p_user_id),
    (select btrim(split_part(a.alias, '.', 1) || ' ' || split_part(a.alias, '.', 2))
      from tnc_private.login_aliases a where a.user_id = p_user_id),
    ''
  );
$$;
revoke all on function tnc_private.reader_display_name(uuid, uuid)
  from public, anon, authenticated, service_role;

create function tnc_private.rename_team_reader(
  p_company_id uuid, p_user_id uuid, p_name text, p_expected_name text
) returns void language plpgsql security definer set search_path = '' as $$
declare
  new_name constant text := btrim(p_name);
  current_name text;
begin
  -- Platform accounts stay read-only, even if they also lead a company.
  if auth.uid() is null or public.tnc_admin_role() is not null or not exists (
    select 1 from public.company_members cm
    where cm.company_id = p_company_id and cm.user_id = auth.uid() and cm.role = 'leitung'
  ) then
    raise exception 'Keine Berechtigung.' using errcode = '42501';
  end if;
  if new_name is null or length(new_name) not between 1 and 120 or new_name ~ '[[:cntrl:]]' then
    raise exception 'Bitte einen Namen mit 1 bis 120 Zeichen eingeben.' using errcode = '22023';
  end if;

  -- Shared with jobs_workspace: person edits and renames run one after another.
  perform pg_advisory_xact_lock(hashtextextended('tnc-jobs:' || p_company_id::text, 0));
  -- Lock the account first, as deleting an access does. Then re-check both sides,
  -- so a concurrent revocation or role change cannot slip in before the write.
  perform 1 from auth.users u where u.id = p_user_id for key share;
  perform 1 from public.company_members cm
    where cm.company_id = p_company_id and cm.user_id = auth.uid() and cm.role = 'leitung'
    for share;
  if not found then
    raise exception 'Keine Berechtigung.' using errcode = '42501';
  end if;
  perform 1
  from public.branch_members bm
  join public.branches b on b.id = bm.branch_id and b.company_id = p_company_id
  join public.company_members target on target.company_id = b.company_id
    and target.user_id = bm.user_id and target.role = 'filialleiter'
  where bm.user_id = p_user_id and bm.active and bm.revoked_at is null
    and not exists (select 1 from tnc_private.platform_admins pa where pa.user_id = bm.user_id)
    and not exists (select 1 from public.company_members other
                    where other.user_id = bm.user_id and other.role <> 'filialleiter')
  order by bm.branch_id limit 1
  for share of bm, target;
  if not found then
    raise exception 'Dieser Ablesezugang ist nicht verfügbar.' using errcode = '42501';
  end if;

  current_name := tnc_private.reader_display_name(p_company_id, p_user_id);
  if current_name = new_name then return; end if;
  if current_name <> btrim(coalesce(p_expected_name, '')) then
    raise exception 'Der Name wurde zwischenzeitlich geändert. Bitte neu laden.' using errcode = '40001';
  end if;

  insert into tnc_private.reader_names (company_id, user_id, full_name)
    values (p_company_id, p_user_id, new_name)
    on conflict (company_id, user_id) do update set full_name = excluded.full_name;
  update tnc_private.job_staff
    set full_name = new_name, revision = revision + 1
    where company_id = p_company_id and reader_id = p_user_id and not archived;
end;
$$;

create function public.tnc_rename_team_reader(
  p_company_id uuid, p_user_id uuid, p_name text, p_expected_name text
) returns void language sql security invoker set search_path = '' as $$
  select tnc_private.rename_team_reader(p_company_id, p_user_id, p_name, p_expected_name);
$$;

revoke all on function tnc_private.rename_team_reader(uuid, uuid, text, text),
  public.tnc_rename_team_reader(uuid, uuid, text, text) from public, anon, authenticated, service_role;
grant execute on function tnc_private.rename_team_reader(uuid, uuid, text, text),
  public.tnc_rename_team_reader(uuid, uuid, text, text) to authenticated;

-- Reads keep their existing access checks and only gain display_name.
CREATE OR REPLACE FUNCTION tnc_private.tnc_team_workspace()
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_company_id uuid;
  v_company_name text;
BEGIN
  SELECT cm.company_id, c.name INTO v_company_id, v_company_name
  FROM public.company_members cm
  JOIN public.companies c ON c.id = cm.company_id
  WHERE cm.user_id = auth.uid() AND cm.role = 'leitung'
  ORDER BY cm.created_at, cm.company_id
  LIMIT 1;

  IF v_company_id IS NULL THEN
    RAISE EXCEPTION 'team forbidden' USING ERRCODE = '42501';
  END IF;

  RETURN jsonb_build_object(
    'company', jsonb_build_object('id', v_company_id, 'name', v_company_name),
    'branches', (
      SELECT coalesce(jsonb_agg(jsonb_build_object('id', b.id, 'name', b.name, 'city', b.city) ORDER BY b.name, b.id), '[]'::jsonb)
      FROM public.branches b WHERE b.company_id = v_company_id
    ),
    'readers', (
      SELECT coalesce(jsonb_agg(jsonb_build_object(
        'user_id', bm.user_id,
        'alias', a.alias,
        'display_name', tnc_private.reader_display_name(v_company_id, bm.user_id),
        'branch_id', b.id,
        'branch_name', b.name,
        'active', bm.active,
        'must_change_password', bm.must_change_password,
        'created_at', bm.created_at,
        'revoked_at', bm.revoked_at
      ) ORDER BY b.name, lower(coalesce(a.alias, '')), bm.user_id), '[]'::jsonb)
      FROM public.branch_members bm
      JOIN public.branches b ON b.id = bm.branch_id AND b.company_id = v_company_id
      JOIN public.company_members target ON target.user_id = bm.user_id AND target.company_id = v_company_id AND target.role = 'filialleiter'
      LEFT JOIN tnc_private.login_aliases a ON a.user_id = bm.user_id
      WHERE NOT EXISTS (SELECT 1 FROM tnc_private.platform_admins pa WHERE pa.user_id = bm.user_id)
        AND NOT EXISTS (SELECT 1 FROM public.company_members other WHERE other.user_id = bm.user_id AND other.role <> 'filialleiter')
    )
  );
END;
$function$;

CREATE OR REPLACE FUNCTION tnc_private.admin_team_workspace(p_company_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  company_name text;
begin
  if auth.uid() is null or not coalesce(public.tnc_is_platform_admin(), false) then
    raise exception 'Kein Zugriff' using errcode = '42501';
  end if;
  select c.name into company_name from public.companies c where c.id = p_company_id;
  if not found then
    raise exception 'Unternehmen nicht verfügbar' using errcode = '42501';
  end if;

  return jsonb_build_object(
    'company', jsonb_build_object('id', p_company_id, 'name', company_name),
    -- A personal alias is unambiguous only for a single company leader.
    'leader_alias', (
      select case when count(*) = 1 then min(a.alias) end
      from public.company_members cm
      left join tnc_private.login_aliases a on a.user_id = cm.user_id
      where cm.company_id = p_company_id and cm.role = 'leitung'
        and not exists (select 1 from tnc_private.platform_admins pa where pa.user_id = cm.user_id)
    ),
    'branches', (
      select coalesce(jsonb_agg(jsonb_build_object(
        'id', b.id, 'company_id', b.company_id, 'name', b.name,
        'city', b.city, 'postal_code', b.postal_code
      ) order by b.name, b.id), '[]'::jsonb)
      from public.branches b where b.company_id = p_company_id
    ),
    'readers', (
      select coalesce(jsonb_agg(jsonb_build_object(
        'user_id', bm.user_id, 'alias', a.alias,
        'display_name', tnc_private.reader_display_name(p_company_id, bm.user_id), 'branch_id', b.id, 'branch_name', b.name,
        'active', bm.active, 'must_change_password', bm.must_change_password,
        'created_at', bm.created_at, 'revoked_at', bm.revoked_at
      ) order by b.name, lower(coalesce(a.alias, '')), bm.user_id), '[]'::jsonb)
      from public.branches b
      join public.branch_members bm on bm.branch_id = b.id
      join public.company_members cm on cm.user_id = bm.user_id
        and cm.company_id = b.company_id and cm.role = 'filialleiter'
      left join tnc_private.login_aliases a on a.user_id = bm.user_id
      where b.company_id = p_company_id
        and not exists (select 1 from tnc_private.platform_admins pa where pa.user_id = bm.user_id)
        and not exists (select 1 from public.company_members other
                        where other.user_id = bm.user_id and other.role <> 'filialleiter')
    )
  );
end;
$function$;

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
      'alias', v_alias, 'display_name', tnc_private.reader_display_name(v_company_id, auth.uid()),
      'must_change_password', true, 'materials', '[]'::jsonb, 'readings', '[]'::jsonb
    );
  END IF;

  RETURN jsonb_build_object(
    'company', jsonb_build_object('id', v_company_id, 'name', v_company_name),
    'branch', jsonb_build_object('id', v_branch_id, 'name', v_branch_name, 'city', v_branch_city),
    'alias', v_alias,
    'display_name', tnc_private.reader_display_name(v_company_id, auth.uid()),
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

create or replace function tnc_private.checked_job_estimate(
  cid uuid, proposed jsonb, old_plan jsonb, old_actual jsonb
) returns jsonb language plpgsql stable set search_path = '' as $$
declare
  line jsonb; worker uuid; caption text; hourly numeric; hrs numeric; revenue numeric;
  qty numeric; price numeric; seen uuid[] := '{}';
  labor jsonb := '[]'; items jsonb := '[]';
begin
  if jsonb_typeof(proposed->'labor') is distinct from 'array'
     or jsonb_typeof(proposed->'expenses') is distinct from 'array'
     or jsonb_array_length(proposed->'labor') not between 1 and 100
     or jsonb_array_length(proposed->'expenses') > 200 then
    raise exception 'Bitte Personaleinsatz und Kostenpositionen prüfen.';
  end if;
  revenue := tnc_private.job_number(proposed->'revenue',0,100000000);
  for line in select * from jsonb_array_elements(proposed->'labor') loop
    worker := (line->>'employeeId')::uuid;
    hrs := tnc_private.job_number(line->'hours',0.01,24);
    if worker is null or worker=any(seen) then raise exception 'Eine Person fehlt oder ist doppelt eingetragen.'; end if;
    seen := array_append(seen,worker);
    select x->>'name', (x->>'rate')::numeric into caption,hourly
    from jsonb_array_elements(coalesce(old_actual->'labor','[]') || coalesce(old_plan->'labor','[]')) x
    where x->>'employeeId'=worker::text limit 1;
    if not found then
      select s.full_name,coalesce(s.hourly,r.hourly) into caption,hourly
      from tnc_private.job_staff s left join tnc_private.job_rates r using(company_id)
      where s.company_id=cid and s.id=worker and not s.archived;
    end if;
    if hourly is null then raise exception 'Person oder Stundensatz fehlt. Bitte das Team prüfen.'; end if;
    if hourly is distinct from tnc_private.job_number(line->'rate',0.01,1000000)
       or caption is distinct from line->>'name' then
      raise exception 'Personaldaten haben sich geändert. Bitte neu laden.';
    end if;
    labor := labor || jsonb_build_object('employeeId',worker,'hours',hrs,'rate',hourly,'name',caption);
  end loop;
  for line in select * from jsonb_array_elements(proposed->'expenses') loop
    caption := btrim(line->>'name');
    qty := tnc_private.job_number(line->'quantity',0.01,100000);
    price := tnc_private.job_number(line->'price',0,1000000);
    if coalesce(line->>'kind','') not in ('equipment','travel','material','other')
       or coalesce(length(caption),0) not between 1 and 120 or round(qty*price,2)>100000000 then
      raise exception 'Kostenposition ungültig.';
    end if;
    items := items || jsonb_build_object('kind',line->>'kind','name',caption,'quantity',qty,'price',price);
  end loop;
  return jsonb_build_object('revenue',revenue,'labor',labor,'expenses',items);
end;
$$;

create or replace function tnc_private.jobs_workspace(p_company_id uuid, p_action jsonb, p_month text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  cid constant uuid := p_company_id;
  platform_role constant text := public.tnc_admin_role();
  today constant date := (statement_timestamp() at time zone 'Europe/Berlin')::date;
  month_start constant date := date_trunc('month',today)::date;
  target date;
  op text := p_action->>'kind';
  body jsonb; rev int; rid uuid; linked uuid; val numeric; offboard boolean;
  person tnc_private.job_staff%rowtype;
  entry tnc_private.jobs%rowtype;
  cost_data jsonb; service_date date;
  conflict constant text := 'Zwischenzeitlich geändert. Bitte neu laden.';
begin
  -- Check platform accounts first, even if a company membership also exists.
  -- SQL NULL is the only read operation. Reject all other payloads before dispatch.
  if auth.uid() is null then
    raise exception 'Keine Berechtigung.' using errcode='42501';
  elsif platform_role is not null then
    if platform_role <> 'owner' or p_action is not null
       or not exists (select 1 from public.companies c where c.id=cid) then
      raise exception 'Keine Berechtigung.' using errcode='42501';
    end if;
  elsif not exists (
    select 1 from public.company_members cm
    where cm.company_id=cid and cm.user_id=auth.uid() and cm.role='leitung'
  ) then raise exception 'Keine Berechtigung.' using errcode='42501'; end if;

  if p_month is not null then
    if p_month !~ '^[0-9]{4}-(0[1-9]|1[0-2])$' then raise exception 'Ungültiger Monat.'; end if;
    target := (p_month || '-01')::date;
  end if;
  if p_action is not null then
    if octet_length(p_action::text)>524288 then raise exception 'Zu viele Daten.'; end if;
    -- Serialize only writes for this company, including the rate lookup in a new plan.
    perform pg_advisory_xact_lock(hashtextextended('tnc-jobs:'||cid::text,0));
    body := case op when 'employee' then p_action->'employee' when 'plan' then p_action->'job'
      when 'actual' then p_action->'job' else p_action end;
    rev := tnc_private.job_number(body->'version',0,2147483646,0)::int;
    if op = 'rate' then
      if octet_length((body->'config')::text)>1500 then raise exception 'Konfiguration ungültig.'; end if;
      val := tnc_private.job_hourly_rate(body->'config');
      if exists (select 1 from jsonb_object_keys(body->'config') k where k not in
        ('mode','manual','monthly','surcharge','weekly','daysPerWeek','holidays','vacation','sick','otherHours')
        or (k<>'mode' and jsonb_typeof(body->'config'->k)<>'number')) then
        raise exception 'Konfiguration ungültig.';
      end if;
      if rev=0 then
        insert into tnc_private.job_rates(company_id,config,hourly) values(cid,body->'config',val)
          on conflict do nothing;
      else
        update tnc_private.job_rates set config=body->'config',hourly=val,revision=rev+1
          where company_id=cid and revision=rev;
      end if;
      if not found then raise exception '%',conflict; end if;
    elsif op = 'employee' then
      rid := (body->>'id')::uuid;
      linked := (body->>'readerId')::uuid;
      if rid is null or coalesce(length(btrim(body->>'name')),0) not between 1 and 120
          or length(coalesce(body->>'role',''))>120
          or jsonb_typeof(body->'archived') is distinct from 'boolean'
          or not (body ? 'rate') then raise exception 'Personaldaten unvollständig.'; end if;
      offboard := (body->>'archived')::boolean;
      if body->>'rate' is not null then
        val := tnc_private.job_number(body->'rate',0.01,1000000);
      end if;
      select * into person from tnc_private.job_staff where company_id=cid and id=rid;
      if coalesce(person.revision,0)<>rev then raise exception '%',conflict; end if;
      -- Same lock order as deleting an access, so neither side can deadlock.
      perform 1 from auth.users u where u.id=linked for key share;
      if linked is not null and not exists(
        select 1 from public.company_members cm
        join public.branch_members bm on bm.user_id=cm.user_id
        join public.branches b on b.id=bm.branch_id and b.company_id=cm.company_id
        where cm.company_id=cid and cm.role='filialleiter' and cm.user_id=linked and bm.active and bm.revoked_at is null
      ) then
        if linked = person.reader_id then linked := null;
        else raise exception 'Dieser Ablesezugang ist nicht verfügbar.'; end if;
      end if;
      if linked is not null and not offboard and exists (
        select 1 from tnc_private.job_staff where company_id=cid and reader_id=linked and not archived and id<>rid
      ) then raise exception 'Dieser Ablesezugang ist bereits einer Person zugeordnet.'; end if;
      -- A linked person has one name. Keep it after unlinking or archiving too.
      if linked is not null and not offboard then
        insert into tnc_private.reader_names(company_id,user_id,full_name)
          values(cid,linked,btrim(body->>'name'))
          on conflict (company_id,user_id) do update set full_name=excluded.full_name
          where reader_names.full_name is distinct from excluded.full_name;
      end if;
      insert into tnc_private.job_staff(company_id,id,full_name,job_role,reader_id,hourly,archived,revision)
        values(cid,rid,btrim(body->>'name'),btrim(coalesce(body->>'role','')),linked,val,offboard,rev+1)
        on conflict (company_id,id) do update set full_name=excluded.full_name,job_role=excluded.job_role,
          reader_id=excluded.reader_id,hourly=excluded.hourly,archived=excluded.archived,revision=excluded.revision;
    elsif op in ('plan','actual','cancel') then
      rid := (body->>'id')::uuid;
      select * into entry from tnc_private.jobs where company_id=cid and id=rid;
      if rid is null or coalesce(entry.revision,0)<>rev or entry.cancelled
         or (op<>'plan' and entry.id is null) then raise exception '%',conflict; end if;
      if entry.service_day < month_start then raise exception 'Der Monat ist bereits abgeschlossen.'; end if;
      if op='plan' then
        service_date := (body->>'date')::date;
        if entry.actual is not null then raise exception 'Bei erfassten Ist-Werten bleibt der Plan unverändert.'; end if;
        if service_date is null or service_date<month_start or service_date>date '9999-12-31'
          or coalesce(length(btrim(body->>'site')),0) not between 1 and 160
          or coalesce(length(btrim(body->>'task')),0) not between 1 and 160 then
          raise exception 'Bitte Einsatzdatum, Ort und Tätigkeit prüfen.';
        end if;
        cost_data := tnc_private.checked_job_estimate(cid,body->'plan',entry.plan,null);
        insert into tnc_private.jobs(company_id,id,service_day,site,task,plan,revision)
          values(cid,rid,service_date,btrim(body->>'site'),btrim(body->>'task'),cost_data,rev+1)
          on conflict(company_id,id) do update set service_day=excluded.service_day,site=excluded.site,
            task=excluded.task,plan=excluded.plan,revision=excluded.revision;
        target := date_trunc('month',service_date)::date;
      elsif op='actual' then
        if entry.service_day>today then raise exception 'Ist-Werte sind erst ab dem Einsatztag möglich.'; end if;
        cost_data := tnc_private.checked_job_estimate(cid,body->'actual',entry.plan,entry.actual);
        update tnc_private.jobs set actual=cost_data,revision=rev+1 where company_id=cid and id=rid;
        target := date_trunc('month',entry.service_day)::date;
      else
        if entry.actual is not null then raise exception 'Dieser Einsatz hat bereits Ist-Werte.'; end if;
        update tnc_private.jobs set cancelled=true,revision=rev+1 where company_id=cid and id=rid;
      end if;
    else raise exception 'Unbekannte Aktion.'; end if;
  end if;

  return jsonb_build_object(
    'companyId',cid, 'config',r.config,'configVersion',coalesce(r.revision,0),'rate',r.hourly,
    'employees',coalesce((
      select jsonb_agg(jsonb_build_object('id',s.id,'name',s.full_name,'role',s.job_role,
        'readerId',s.reader_id,'rate',s.hourly,'archived',s.archived,'version',s.revision) order by s.full_name,s.id)
      from tnc_private.job_staff s where s.company_id=cid
    ),'[]'::jsonb),
    'jobs',coalesce((
      select jsonb_agg(jsonb_build_object('id',j.id,'site',j.site,'task',j.task,'date',j.service_day,
        'plan',j.plan,'actual',j.actual,'version',j.revision) order by j.service_day,j.site,j.id)
      from tnc_private.jobs j where target is not null and j.company_id=cid and not j.cancelled
        and j.service_day>=month_start-interval '13 months' and j.service_day>=target
        and j.service_day<(target+interval '1 month')::date
    ),'[]'::jsonb)
  ) from (values(cid)) as c(company_id)
    left join tnc_private.job_rates r using(company_id);
end;
$$;

notify pgrst, 'reload schema';