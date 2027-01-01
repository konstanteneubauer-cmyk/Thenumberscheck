-- Previously saved job totals and historical company settings are not rewritten.
alter table tnc_private.job_staff add column pay jsonb;

create function tnc_private.staff_cost(pay jsonb, hourly numeric, calendar jsonb, site text)
returns numeric language sql immutable set search_path='' as $$
  select case when pay is null then hourly when pay->>'mode'='flat'
    then tnc_private.job_number(pay->'amount',0.01,1000000)
    else tnc_private.payroll_hourly(pay,calendar,site) end;
$$;

-- An exceptionally short planning year can leave zero productive hours. The team must remain editable.
create function tnc_private.staff_cost_preview(pay jsonb,hourly numeric,calendar jsonb)
returns numeric language plpgsql immutable set search_path='' as $$
begin return tnc_private.staff_cost(pay,hourly,calendar,null);
exception when raise_exception then return null; end;
$$;
CREATE OR REPLACE FUNCTION tnc_private.staff_job_estimate(cid uuid, proposed jsonb, old_plan jsonb, old_actual jsonb, calendar jsonb, site text)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
declare
  line jsonb; worker uuid; caption text; hourly numeric; flat boolean; hrs numeric; revenue numeric;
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
    select x->>'name', (x->>'rate')::numeric , coalesce(x->'flat'='true'::jsonb,false) into caption,hourly,flat
    from jsonb_array_elements(coalesce(old_actual->'labor','[]') || coalesce(old_plan->'labor','[]')) x
    where x->>'employeeId'=worker::text limit 1;
    if not found then
      select s.full_name,tnc_private.staff_cost(s.pay,s.hourly,calendar,site), coalesce(s.pay->>'mode'='flat',false) into caption,hourly,flat
      from tnc_private.job_staff s
      where s.company_id=cid and s.id=worker and not s.archived;
    end if;
    if hourly is null then raise exception 'Person oder Stundensatz fehlt. Bitte das Team prüfen.'; end if;
    if hourly is distinct from tnc_private.job_number(line->'rate',0.01,1000000)
       or coalesce(line->'flat','false'::jsonb) is distinct from to_jsonb(flat)
       or caption is distinct from line->>'name' then
      raise exception 'Personaldaten haben sich geändert. Bitte neu laden.';
    end if;
    labor := labor || (jsonb_build_object('employeeId',worker,'hours',hrs,'rate',hourly,'name',caption)
      || case when flat then '{"flat":true}'::jsonb else '{}'::jsonb end);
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
$function$;
CREATE OR REPLACE FUNCTION tnc_private.jobs_workspace(p_company_id uuid, p_action jsonb, p_month text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
  cal jsonb; cfg jsonb;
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
    if op = 'employee' then
      rid := (body->>'id')::uuid;
      linked := (body->>'readerId')::uuid;
      if rid is null or coalesce(length(btrim(body->>'name')),0) not between 1 and 120
          or length(coalesce(body->>'role',''))>120
          or jsonb_typeof(body->'archived') is distinct from 'boolean'
          or not (body ? 'rate') then raise exception 'Personaldaten unvollständig.'; end if;
      offboard := (body->>'archived')::boolean;
      select * into person from tnc_private.job_staff where company_id=cid and id=rid;
      if coalesce(person.revision,0)<>rev then raise exception '%',conflict; end if;
      cfg := nullif(body->'pay','null'::jsonb);
      if not (body ? 'pay') and person.pay is not null then raise exception 'Bitte laden Sie die Personaldaten neu.'; end if;
      if cfg is not null then
        if jsonb_typeof(cfg)<>'object' or octet_length(cfg::text)>1000
          or coalesce(cfg->>'mode','') not in ('flat','gross') then raise exception 'Kostenart ungültig.'; end if;
        if exists(select from jsonb_object_keys(cfg) k where
          not (k=any(case when cfg->>'mode'='flat' then array['mode','amount']
            else array['mode','monthly','hourlyGross','surcharge','weekly','weekMask','vacation'] end))
          or (k<>'mode' and jsonb_typeof(cfg->k)<>'number')) then raise exception 'Kostenangaben ungültig.'; end if;
        cal := tnc_private.payroll_calendar(cid,extract(year from today)::int);
        perform tnc_private.staff_cost(cfg,null,cal,null);
        if cfg->>'mode'='gross' then
          perform tnc_private.staff_cost(cfg,null,jsonb_set(cal,'{sites}',jsonb_build_array(s)),null)
            from jsonb_array_elements(cal->'sites') s;
        end if;
      elsif body->>'rate' is not null then
        val := tnc_private.job_number(body->'rate',0.01,1000000);
      elsif not offboard then
        raise exception 'Bitte die Personalkosten für diese Person festlegen.';
      end if;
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
      insert into tnc_private.job_staff(company_id,id,full_name,job_role,reader_id,hourly,pay,archived,revision)
        values(cid,rid,btrim(body->>'name'),btrim(coalesce(body->>'role','')),linked,val,cfg,offboard,rev+1)
        on conflict (company_id,id) do update set full_name=excluded.full_name,job_role=excluded.job_role,
          reader_id=excluded.reader_id,hourly=excluded.hourly,pay=excluded.pay,archived=excluded.archived,revision=excluded.revision;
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
        cal := tnc_private.payroll_calendar(cid,extract(year from service_date)::int);
        cost_data := tnc_private.staff_job_estimate(cid,body->'plan',entry.plan,null,cal,body->>'site');
        insert into tnc_private.jobs(company_id,id,service_day,site,task,plan,revision)
          values(cid,rid,service_date,btrim(body->>'site'),btrim(body->>'task'),cost_data,rev+1)
          on conflict(company_id,id) do update set service_day=excluded.service_day,site=excluded.site,
            task=excluded.task,plan=excluded.plan,revision=excluded.revision;
        target := date_trunc('month',service_date)::date;
      elsif op='actual' then
        if entry.service_day>today then raise exception 'Ist-Werte sind erst ab dem Einsatztag möglich.'; end if;
        cal := tnc_private.payroll_calendar(cid,extract(year from entry.service_day)::int);
        cost_data := tnc_private.staff_job_estimate(cid,body->'actual',entry.plan,entry.actual,cal,entry.site);
        update tnc_private.jobs set actual=cost_data,revision=rev+1 where company_id=cid and id=rid;
        target := date_trunc('month',entry.service_day)::date;
      else
        if entry.actual is not null then raise exception 'Dieser Einsatz hat bereits Ist-Werte.'; end if;
        update tnc_private.jobs set cancelled=true,revision=rev+1 where company_id=cid and id=rid;
      end if;
    else raise exception 'Unbekannte Aktion.'; end if;
  end if;

  if cal is null or (cal->>'year')::int<>extract(year from coalesce(target,today))::int then
    cal := tnc_private.payroll_calendar(cid,extract(year from coalesce(target,today))::int);
  end if;
  return jsonb_build_object(
    'companyId',cid, 'calendar',cal,'config',null,'configVersion',0,'rate',null,
    'employees',coalesce((
      select jsonb_agg(jsonb_build_object('id',s.id,'name',s.full_name,'role',s.job_role,
        'readerId',s.reader_id,'pay',s.pay,'rate',tnc_private.staff_cost_preview(s.pay,s.hourly,cal),'archived',s.archived,'version',s.revision) order by s.full_name,s.id)
      from tnc_private.job_staff s where s.company_id=cid
    ),'[]'::jsonb),
    'jobs',coalesce((
      select jsonb_agg(jsonb_build_object('id',j.id,'site',j.site,'task',j.task,'date',j.service_day,
        'plan',j.plan,'actual',j.actual,'version',j.revision) order by j.service_day,j.site,j.id)
      from tnc_private.jobs j where target is not null and j.company_id=cid and not j.cancelled
        and j.service_day>=month_start-interval '13 months' and j.service_day>=target
        and j.service_day<(target+interval '1 month')::date
    ),'[]'::jsonb)
  );
end;
$function$;

revoke all on function tnc_private.staff_cost(jsonb,numeric,jsonb,text),
  tnc_private.staff_cost_preview(jsonb,numeric,jsonb),
  tnc_private.staff_job_estimate(uuid,jsonb,jsonb,jsonb,jsonb,text) from public,anon,authenticated;
