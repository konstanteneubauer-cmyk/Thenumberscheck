-- Preserve per-visit contracts submitted with the earlier workspace. New contracts
-- choose a billing period explicitly. An absent holiday region includes holidays.
alter table tnc_private.job_series
  add column holiday_region text check (holiday_region in ('BW','BY','BE','BB','HB','HH','HE','MV','NI','NW','RP','SL','SN','ST','SH','TH')),
  add column revenue_mode text not null default 'visit' check (revenue_mode in ('visit','once','monthly')),
  add column once_due date;

create function tnc_private.payroll_holidays(y int,region text) returns date[]
language sql immutable strict set search_path='' as $$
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
 )
 select array_agg(dt order by dt) from holidays;
$$;
create or replace function tnc_private.payroll_days(y int, region text) returns jsonb
language sql immutable set search_path='' as $$
 with base as (select make_date(y,1,1) start_day),
 holidays as (select unnest(tnc_private.payroll_holidays(y,coalesce(region,'DE'))) dt), dates as (select start_day+i as d from base, generate_series(0,make_date(y,12,31)-start_day) i),
 weeks as (select extract(isodow from d) weekday, count(*) paid, count(*) filter (where h.dt is null) available
   from dates left join holidays h on d=h.dt group by 1)
 select jsonb_build_object('paid',jsonb_agg(paid order by weekday),'days',jsonb_agg(available order by weekday)) from weeks;
$$;

-- The editor needs actual dates for previews, including when a December start
-- first matches in January. Existing payroll totals use the same holiday list.
create function tnc_private.series_holiday_calendar(y int) returns jsonb
language sql immutable strict set search_path='' as $$
 select jsonb_object_agg(region,to_jsonb(tnc_private.payroll_holidays(y,region) ||
   array(select day from unnest(tnc_private.payroll_holidays(least(y+1,9999),region)) day
         where extract(year from day)>y and extract(month from day)=1)))
 from unnest(array['BW','BY','BE','BB','HB','HH','HE','MV','NI','NW','RP','SL','SN','ST','SH','TH']) region;
$$;

create function tnc_private.next_series_visit(cid uuid,sid uuid,first_day date,last_day date,mask int,region text)
returns date language plpgsql stable set search_path='' as $$
declare d date := first_day; last_year int; holidays date[] := '{}';
begin
  if mask is null or mask not between 1 and 127 then return null; end if;
  while d <= coalesce(last_day,date '9999-12-31') and d <= date '9999-12-31' loop
    if region is not null and last_year is distinct from extract(year from d)::int then
      last_year := extract(year from d)::int;
      holidays := tnc_private.payroll_holidays(last_year,region);
    end if;
    if tnc_private.series_weekday(mask,d) and not (d=any(holidays))
      and not exists(select from tnc_private.jobs j where j.company_id=cid and j.series_id=sid and j.service_day=d and j.cancelled)
    then return d; end if;
    d := d+1;
  end loop;
  return null;
end;
$$;

create or replace function tnc_private.scheduled_jobs(cid uuid, target date)
returns jsonb language sql stable strict set search_path='' as $$
  with series as materialized (
    select s.*,coalesce(tnc_private.payroll_holidays(extract(year from target)::int,s.holiday_region),'{}') holidays,
      jsonb_build_object('id',s.id,'start',s.starts_on,'end',s.ends_on,'weekMask',s.week_mask,
        'version',s.revision,'skipHolidays',s.holiday_region is not null,'region',s.holiday_region,
        'revenueMode',s.revenue_mode,'amount',s.plan->'revenue') as rule
    from tnc_private.job_series s where s.company_id=cid
  ), visits as (
    select j.id,j.site,j.task,j.service_day,j.plan,j.actual,j.revision,j.series_id
    from tnc_private.jobs j where j.company_id=cid and not j.cancelled and j.service_day>=target
      and j.service_day<(target+interval '1 month')::date
    union all
    select tnc_private.series_occurrence_id(s.id,target+n),s.site,s.task,target+n,s.plan,null::jsonb,1,s.id
    from series s cross join lateral generate_series(greatest(0,s.starts_on-target),
      least((target + interval '1 month')::date-1-target,coalesce(s.ends_on-target,31))) n
    where tnc_private.series_weekday(s.week_mask,target+n) and not (target+n=any(s.holidays))
      and not exists(select 1 from tnc_private.jobs j where j.company_id=cid
        and j.series_id=s.id and j.service_day=target+n)
  ), priced as (
    select v.*,s.rule,case when s.revenue_mode in ('monthly','once') then
        case when (s.revenue_mode='once' and v.service_day=s.once_due) or
          (s.revenue_mode='monthly' and v.service_day=min(v.service_day) over(partition by v.series_id))
        then s.plan->'revenue' else '0'::jsonb end end as fee
    from visits v left join series s on s.id=v.series_id
  )
  select coalesce(jsonb_agg(jsonb_build_object('id',id,'site',site,'task',task,'date',service_day,
    'plan',case when fee is null then plan else jsonb_set(plan,'{revenue}',fee) end,
    'actual',case when fee is null then actual else jsonb_set(actual-'contractRevenueOverride','{revenue}',
      coalesce(actual->'contractRevenueOverride',fee)) end,'version',revision)
    || case when rule is null then '{}'::jsonb else jsonb_build_object('series',rule) end
    order by service_day,site,id),'[]'::jsonb) from priced;
$$;

revoke all on function tnc_private.payroll_holidays(int,text),tnc_private.series_holiday_calendar(int),
  tnc_private.next_series_visit(uuid,uuid,date,date,int,text) from public,anon,authenticated;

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
  series tnc_private.job_series%rowtype;
  holiday_region_code text; site_region text; billing text; allocated numeric; matches int;
  starts date; ends date; mask int;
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
      when 'actual' then p_action->'job' when 'series' then p_action->'job' else p_action end;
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
    elsif op = 'series' then
      rid := (body->>'id')::uuid;
      starts := (p_action->'rule'->>'start')::date;
      ends := (p_action->'rule'->>'end')::date;
      mask := tnc_private.job_number(p_action->'rule'->'weekMask',1,127,0)::int;
      billing := coalesce(p_action->'rule'->>'revenueMode','visit');
      if billing not in ('visit','monthly','once') or
        (p_action->'rule' ? 'skipHolidays' and jsonb_typeof(p_action->'rule'->'skipHolidays')<>'boolean') then
        raise exception 'Bitte Feiertagsregel und Einnahmen prüfen.';
      end if;
      if starts is null or starts<month_start or starts>date '9999-12-31' or ends>date '9999-12-31' then
        raise exception 'Bitte den Zeitraum der Einsatzserie prüfen.';
      end if;
      if (p_action->'rule'->>'skipHolidays')::boolean then
        cal := tnc_private.payroll_calendar(cid,extract(year from starts)::int);
        select count(*),min(x->>'region') into matches,site_region from jsonb_array_elements(cal->'sites') x
        where lower(btrim(body->>'site')) in (lower(btrim(x->>'name')),
          lower(btrim(concat_ws(' · ',x->>'name',nullif(x->>'city','')))));
        holiday_region_code := p_action->'rule'->>'region';
        if coalesce(holiday_region_code,'') not in ('BW','BY','BE','BB','HB','HH','HE','MV','NI','NW','RP','SL','SN','ST','SH','TH')
          or (matches=1 and site_region<>'DE' and holiday_region_code is distinct from site_region) then
          raise exception 'Bitte das Bundesland des Einsatzorts prüfen.';
        end if;
      end if;
      -- Creation retries validate against the original schedule, not later cancellations.
      service_date := tnc_private.next_series_visit(cid,null,starts,ends,mask,holiday_region_code);
      if rid is null or rev<>0 or service_date is null or starts is null or starts<month_start
        or service_date is distinct from (body->>'date')::date
        or service_date>date '9999-12-31' or ends<service_date or ends>date '9999-12-31'
        or coalesce(length(btrim(body->>'site')),0) not between 1 and 160
        or coalesce(length(btrim(body->>'task')),0) not between 1 and 160 then
        raise exception 'Bitte Startdatum, Wochentage, Enddatum und Einsatzdaten prüfen.';
      end if;
      cal := tnc_private.payroll_calendar(cid,extract(year from service_date)::int);
      cost_data := tnc_private.staff_job_estimate(cid,body->'plan',null,null,cal,body->>'site');
      insert into tnc_private.job_series(company_id,id,starts_on,ends_on,week_mask,site,task,plan,holiday_region,revenue_mode,once_due)
        values(cid,rid,starts,ends,mask,btrim(body->>'site'),btrim(body->>'task'),cost_data,holiday_region_code,billing,
          case when billing='once' then service_date end)
        on conflict (company_id,id) do nothing;
      if not found and not exists (select 1 from tnc_private.job_series s where s.company_id=cid and s.id=rid
        and s.starts_on=starts and s.ends_on is not distinct from ends and s.week_mask=mask and s.revision=1
        and s.holiday_region is not distinct from holiday_region_code and s.revenue_mode=billing
        and s.site=btrim(body->>'site') and s.task=btrim(body->>'task') and s.plan=cost_data)
      then raise exception '%',conflict; end if;
      target := date_trunc('month',service_date)::date;
    elsif op = 'endSeries' then
      rid := (body->>'id')::uuid;
      service_date := (body->>'from')::date;
      update tnc_private.job_series s set ends_on=service_date-1,revision=revision+1
        where s.company_id=cid and s.id=rid and s.revision=rev
          and service_date>=greatest(s.starts_on,month_start)
          and (s.ends_on is null or service_date<=s.ends_on)
          and tnc_private.series_weekday(s.week_mask,service_date)
          and (s.holiday_region is null or not (service_date=any(tnc_private.payroll_holidays(extract(year from service_date)::int,s.holiday_region))));
      if not found then raise exception '%',conflict; end if;
      update tnc_private.jobs set cancelled=true,revision=revision+1
        where company_id=cid and series_id=rid and service_day>=service_date and actual is null and not cancelled;
    elsif op in ('plan','actual','cancel') then
      rid := (body->>'id')::uuid;
      -- Locking is shared with every personnel/job write for this company.
      if body->'series'->>'id' is not null then
        service_date := (body->>'date')::date;
        select * into series from tnc_private.job_series s
          where s.company_id=cid and s.id=(body->'series'->>'id')::uuid;
        if series.id is null or service_date is null or service_date<month_start
          or rid is distinct from tnc_private.series_occurrence_id(series.id,service_date)
        then raise exception '%',conflict; end if;
        if not exists (select 1 from tnc_private.jobs j where j.company_id=cid and j.id=rid) then
          if rev<>1 or service_date<series.starts_on or service_date>series.ends_on
            or service_date=any(tnc_private.payroll_holidays(extract(year from service_date)::int,series.holiday_region))
            or not tnc_private.series_weekday(series.week_mask,service_date)
          then raise exception '%',conflict; end if;
          insert into tnc_private.jobs(company_id,id,series_id,service_day,site,task,plan)
            values(cid,rid,series.id,service_date,series.site,series.task,series.plan);
        end if;
      end if;
      select * into entry from tnc_private.jobs where company_id=cid and id=rid;
      if entry.series_id is distinct from series.id then raise exception '%',conflict; end if;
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
        if series.revenue_mode in ('monthly','once') then
          select (v->'plan'->>'revenue')::numeric into allocated from jsonb_array_elements(
            tnc_private.scheduled_jobs(cid,date_trunc('month',entry.service_day)::date)) v where v->>'id'=rid::text;
          if allocated is distinct from (body->'plan'->>'revenue')::numeric then raise exception '%',conflict; end if;
          if allocated is distinct from (cost_data->>'revenue')::numeric then
            if allocated=0 then raise exception 'Für diesen Termin ist kein eigener Umsatz vorgesehen.'; end if;
            cost_data := cost_data || jsonb_build_object('contractRevenueOverride',cost_data->'revenue');
          end if;
        end if;
        update tnc_private.jobs set actual=cost_data,revision=rev+1 where company_id=cid and id=rid;
        target := date_trunc('month',entry.service_day)::date;
      else
        if entry.actual is not null then raise exception 'Dieser Einsatz hat bereits Ist-Werte.'; end if;
        update tnc_private.jobs set cancelled=true,revision=rev+1 where company_id=cid and id=rid;
        if series.revenue_mode='once' and series.once_due=entry.service_day then
          update tnc_private.job_series set once_due=tnc_private.next_series_visit(
            cid,series.id,entry.service_day+1,series.ends_on,series.week_mask,series.holiday_region)
            where company_id=cid and id=series.id;
        end if;
      end if;
    else raise exception 'Unbekannte Aktion.'; end if;
  end if;

  if cal is null or (cal->>'year')::int<>extract(year from coalesce(target,today))::int then
    cal := tnc_private.payroll_calendar(cid,extract(year from coalesce(target,today))::int);
  end if;
  if target is not null then
    cal := cal || jsonb_build_object('holidays',tnc_private.series_holiday_calendar(extract(year from target)::int));
  end if;
  return jsonb_build_object(
    'companyId',cid, 'calendar',cal,'config',null,'configVersion',0,'rate',null,
    'employees',coalesce((
      select jsonb_agg(jsonb_build_object('id',s.id,'name',s.full_name,'role',s.job_role,
        'readerId',s.reader_id,'pay',s.pay,'rate',tnc_private.staff_cost_preview(s.pay,s.hourly,cal),'archived',s.archived,'version',s.revision) order by s.full_name,s.id)
      from tnc_private.job_staff s where s.company_id=cid
    ),'[]'::jsonb),
    'jobs',case when target >= month_start - interval '13 months' then tnc_private.scheduled_jobs(cid,target) else '[]'::jsonb end
  );
end;
$function$;
notify pgrst,'reload schema';
