-- Recurring nationwide and state-wide holidays. No external calendar requests or salary transfers.
create function tnc_private.payroll_easter(y int) returns date language plpgsql immutable strict set search_path='' as $$
declare
  a int := y%19; b int := y/100; c int := y%100;
  h int := (19*a+b-b/4-(b-(b+8)/25+1)/3+15)%30;
  l int := (32+2*(b%4)+2*(c/4)-h-c%4)%7;
  n int := h+l-7*((a+11*h+22*l)/451)+114;
begin return make_date(y,n/31,n%31+1); end;
$$;

create function tnc_private.payroll_days(y int, region text) returns jsonb
language sql immutable set search_path='' as $$
 with base as (select tnc_private.payroll_easter(y) e, make_date(y,1,1) start_day),
 holidays as (
   select distinct dt from base cross join lateral (values
     (start_day,true),(e-2,true),(e+1,true),(make_date(y,5,1),true),(e+39,true),(e+50,true),
     (make_date(y,10,3),true),(make_date(y,12,25),true),(make_date(y,12,26),true),
     (make_date(y,1,6),region in ('BW','BY','ST')),
     (make_date(y,3,8),region in ('BE','MV')),
     (e,region='BB'),(e+49,region='BB'),
     (e+60,region in ('BW','BY','HE','NW','RP','SL')),
     (make_date(y,8,15),region='SL'),
     (make_date(y,9,20),region='TH'),
     (make_date(y,10,31),region in ('BB','HB','HH','MV','NI','SN','ST','SH','TH')),
     (make_date(y,11,1),region in ('BW','BY','NW','RP','SL')),
     (make_date(y,11,22) - ((extract(isodow from make_date(y,11,22))::int+4)%7),region='SN')
   ) as h(dt,applies) where applies
 ), dates as (select start_day+i as d from base, generate_series(0,make_date(y,12,31)-start_day) i),
 weeks as (select extract(isodow from d) weekday, count(*) paid, count(*) filter (where h.dt is null) available
   from dates left join holidays h on d=h.dt group by 1)
 select jsonb_build_object('paid',jsonb_agg(paid order by weekday),'days',jsonb_agg(available order by weekday)) from weeks;
$$;

create function tnc_private.payroll_calendar(cid uuid,y int) returns jsonb
language sql stable set search_path='' as $$
 with locations as materialized (
   select b.id,b.name,b.city, coalesce(
      (select region from tnc_private.payroll_postal_regions p where p.codes @>
         (case when b.postal_code ~ '^[0-9]{5}$' then b.postal_code::int end)),
      (select region from tnc_private.payroll_places p where p.place=lower(trim(b.city)) and p.postal=coalesce(trim(b.postal_code),''))
    ) region
   from public.branches b where b.company_id=cid
 ), calendars as materialized (
   select code,tnc_private.payroll_days(y,code) cal from
   (select distinct coalesce(region,'DE') code from locations union select 'DE') regions
 )
 select jsonb_build_object('year',y,'paid',cal->'paid','national',cal->'days','sites',coalesce((
   select jsonb_agg(jsonb_build_object('id',id,'name',name,'city',coalesce(city,''),'region',coalesce(region,'DE'),
     'days',c.cal->'days') order by name,id) from locations join calendars c on c.code=coalesce(region,'DE')
 ),'[]'::jsonb)) from calendars where code='DE';
$$;

-- Legacy automatic configurations are read through the new planning model, without rewriting historical jobs.
create function tnc_private.payroll_config(c jsonb) returns jsonb language sql immutable strict set search_path='' as $$
 select case when c->>'mode'='manual' or c ? 'weekMask' then c else
   (c - array['daysPerWeek','holidays','sick','otherHours'])
   || jsonb_build_object('weekMask',(1 << (c->>'daysPerWeek')::int)-1) end;
$$;

create function tnc_private.payroll_hourly(c jsonb, calendar jsonb, site text default null)
returns numeric language plpgsql immutable set search_path='' as $$
declare
  mask int; weekdays int; weekly numeric; vacation numeric; base numeric; paid numeric; available numeric; hours numeric; monthly numeric;
begin
  if c is null then return null; end if;
  if c->>'mode'='manual' then return tnc_private.job_hourly_rate(c); end if;
  if coalesce(c->>'mode','') not in ('gross','total') then raise exception 'Unbekannte Berechnung.'; end if;
  mask := tnc_private.job_number(c->'weekMask',1,127,0)::int;
  select count(*) into weekdays from generate_series(0,6) d where (mask & (1 << d))>0;
  weekly := tnc_private.job_number(c->'weekly',0.01,weekdays*24);
  vacation := tnc_private.job_number(c->'vacation',0,366,0);
  with locations as (
    select s from jsonb_array_elements(calendar->'sites') s
  ), matches as (select s from locations where lower(trim(site)) in (lower(trim(s->>'name')),lower(trim((s->>'name') || ' · ' || (s->>'city'))))),
  selected as (
    select s->'days' as days from matches where (select count(*) from matches)=1
    union all select s->'days' from locations where (select count(*) from matches)<>1
    union all select calendar->'national' where not exists(select 1 from locations)
  ) select sum((days->>d)::int)::numeric/(select count(*) from selected)
    into available from selected, generate_series(0,6) d where (mask & (1 << d))>0;
  select sum((calendar->'paid'->>d)::int) into paid from generate_series(0,6) d where (mask & (1 << d))>0;
  hours:=round(weekly*(available-vacation)/weekdays,2);
  if hours is null or hours<=0 then raise exception 'Bitte Urlaubstage und Wochenstunden prüfen.'; end if;
  if c ? 'hourlyGross' then
    if c->>'mode'<>'gross' or c ? 'monthly' then raise exception 'Bruttolohn ungültig.'; end if;
    base := tnc_private.job_number(c->'hourlyGross',0.01,1000000)*paid*weekly/(weekdays*12);
  else base := tnc_private.job_number(c->'monthly',0.01,1000000); end if;
  monthly := round(base*(1+case when c->>'mode'='gross' then tnc_private.job_number(c->'surcharge',0,1000)/100 else 0 end),2);
  return tnc_private.job_number(to_jsonb(round(monthly*12/hours,2)),0.01,1000000);
end;
$$;
CREATE OR REPLACE FUNCTION tnc_private.checked_job_estimate(cid uuid, proposed jsonb, old_plan jsonb, old_actual jsonb, default_rate numeric)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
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
      select s.full_name,coalesce(s.hourly,default_rate) into caption,hourly
      from tnc_private.job_staff s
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
  cal jsonb; default_rate numeric; cfg jsonb;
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
      cfg := tnc_private.payroll_config(body->'config');
      if exists (select 1 from jsonb_object_keys(cfg) k where k not in
        ('mode','manual','monthly','surcharge','weekly','weekMask','vacation','hourlyGross')
        or (k<>'mode' and jsonb_typeof(cfg->k)<>'number')) then
        raise exception 'Konfiguration ungültig.';
      end if;
      cal := tnc_private.payroll_calendar(cid,extract(year from today)::int);
      val := tnc_private.payroll_hourly(cfg,cal);
      -- Each branch must also have a valid result before accepting this company default.
      perform tnc_private.payroll_hourly(cfg,jsonb_set(cal,'{sites}',jsonb_build_array(s)))
        from jsonb_array_elements(cal->'sites') s;
      if rev=0 then
        insert into tnc_private.job_rates(company_id,config,hourly) values(cid,cfg,val)
          on conflict do nothing;
      else
        update tnc_private.job_rates set config=cfg,hourly=val,revision=rev+1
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
        cal := tnc_private.payroll_calendar(cid,extract(year from service_date)::int);
        select tnc_private.payroll_hourly(tnc_private.payroll_config(r.config),cal,body->>'site') into default_rate
          from tnc_private.job_rates r where r.company_id=cid;
        cost_data := tnc_private.checked_job_estimate(cid,body->'plan',entry.plan,null,default_rate);
        insert into tnc_private.jobs(company_id,id,service_day,site,task,plan,revision)
          values(cid,rid,service_date,btrim(body->>'site'),btrim(body->>'task'),cost_data,rev+1)
          on conflict(company_id,id) do update set service_day=excluded.service_day,site=excluded.site,
            task=excluded.task,plan=excluded.plan,revision=excluded.revision;
        target := date_trunc('month',service_date)::date;
      elsif op='actual' then
        if entry.service_day>today then raise exception 'Ist-Werte sind erst ab dem Einsatztag möglich.'; end if;
        cal := tnc_private.payroll_calendar(cid,extract(year from entry.service_day)::int);
        select tnc_private.payroll_hourly(tnc_private.payroll_config(r.config),cal,entry.site) into default_rate
          from tnc_private.job_rates r where r.company_id=cid;
        cost_data := tnc_private.checked_job_estimate(cid,body->'actual',entry.plan,entry.actual,default_rate);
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
    'companyId',cid, 'calendar',cal,'config',tnc_private.payroll_config(r.config),'configVersion',coalesce(r.revision,0),'rate',tnc_private.payroll_hourly(tnc_private.payroll_config(r.config),cal),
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
$function$;
revoke all on function tnc_private.payroll_easter(int), tnc_private.payroll_days(int,text),
 tnc_private.payroll_calendar(uuid,int), tnc_private.payroll_config(jsonb), tnc_private.payroll_hourly(jsonb,jsonb,text),
 tnc_private.checked_job_estimate(uuid,jsonb,jsonb,jsonb,numeric) from public, anon, authenticated;
