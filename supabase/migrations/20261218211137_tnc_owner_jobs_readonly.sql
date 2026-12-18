-- Owner-only support reads within the existing RPC. Preserve function grants,
-- private table isolation, company scoping and all leadership write checks.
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
          or not (body ? 'rate') then raise exception 'Mitarbeiterdaten unvollständig.'; end if;
      offboard := (body->>'archived')::boolean;
      if body->>'rate' is not null then
        val := tnc_private.job_number(body->'rate',0.01,1000000);
      end if;
      select * into person from tnc_private.job_staff where company_id=cid and id=rid;
      if coalesce(person.revision,0)<>rev then raise exception '%',conflict; end if;
      if linked is not null and not exists(
        select 1 from public.company_members cm
        join public.branch_members bm on bm.user_id=cm.user_id
        join public.branches b on b.id=bm.branch_id and b.company_id=cm.company_id
        where cm.company_id=cid and cm.role='filialleiter' and cm.user_id=linked and bm.active and bm.revoked_at is null
      ) then
        if linked = person.reader_id then linked := null;
        else raise exception 'Dieser Ableser ist nicht verfügbar.'; end if;
      end if;
      if linked is not null and not offboard and exists (
        select 1 from tnc_private.job_staff where company_id=cid and reader_id=linked and not archived and id<>rid
      ) then raise exception 'Dieser Ableser ist bereits einem Mitarbeiter zugeordnet.'; end if;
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
