-- Preserve each existing series and its occurrence IDs. Its original month_day
-- remains the first day; additional dates are sorted and stored on the same series.
create function tnc_private.valid_extra_month_days(first_day int, extra int[])
returns boolean language sql immutable set search_path='' as $$
  select extra='{}' or (first_day is not null and first_day>0 and cardinality(extra)<=30
    and extra=array(select distinct day from unnest(extra) day
                    where day>first_day and day<=31 order by day));
$$;
alter table tnc_private.job_series add column extra_month_days integer[] not null default '{}'
  check (tnc_private.valid_extra_month_days(month_day,extra_month_days));

create function tnc_private.series_month_days(first_day int, extra int[])
returns int[] language sql immutable strict set search_path='' as $$
  select array_prepend(first_day,extra);
$$;

-- Older clients send monthDay. A monthly selection is sorted and deduplicated
-- before storing or comparing it; [0] remains the separate month-end rule.
create function tnc_private.read_month_days(rule jsonb)
returns int[] language plpgsql immutable set search_path='' as $$
declare days int[];
begin
  if rule->>'monthDays' is null then
    if rule->>'monthDay' is null then return null; end if;
    return array[tnc_private.job_number(rule->'monthDay',0,31,0)::int];
  end if;
  if jsonb_typeof(rule->'monthDays')<>'array' then raise exception 'Bitte die Monatstage prüfen.'; end if;
  if jsonb_array_length(rule->'monthDays') not between 1 and 31 then raise exception 'Bitte 1 bis 31 Monatstage wählen.'; end if;
  select array_agg(distinct d order by d) into days from (
    select tnc_private.job_number(value,0,31,0)::int d from jsonb_array_elements(rule->'monthDays')
  ) picked;
  if days[1]=0 and cardinality(days)>1 then raise exception 'Bitte feste Monatstage oder den letzten Kalendertag wählen.'; end if;
  return days;
end;
$$;

create function tnc_private.series_matches_days(mask int, days int[], service_date date)
returns boolean language sql immutable set search_path='' as $$
  select case when days is null then tnc_private.series_weekday(mask,service_date)
              when days[1]=0 then extract(day from service_date+1)=1
              else extract(day from service_date)::int=any(days) end;
$$;
revoke all on function tnc_private.valid_extra_month_days(int,int[]),tnc_private.series_month_days(int,int[]),
  tnc_private.read_month_days(jsonb),tnc_private.series_matches_days(int,int[],date) from public,anon,authenticated;

CREATE OR REPLACE FUNCTION tnc_private.next_series_visit_on_days(cid uuid, sid uuid, first_day date, last_day date, mask integer, region text, days integer[])
 RETURNS date
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
declare d date := first_day; last_year int; holidays date[] := '{}';
begin
  if mask is null or mask not between 1 and 127 then return null; end if;
  while d <= coalesce(last_day,date '9999-12-31') and d <= date '9999-12-31' loop
    if region is not null and last_year is distinct from extract(year from d)::int then
      last_year := extract(year from d)::int;
      holidays := tnc_private.payroll_holidays(last_year,region);
    end if;
    if tnc_private.series_matches_days(mask,days,d) and not (d=any(holidays))
      and not exists(select from tnc_private.jobs j where j.company_id=cid and j.series_id=sid and j.service_day=d and j.cancelled)
    then return d; end if;
    d := d+1;
  end loop;
  return null;
end;
$function$;

revoke all on function tnc_private.next_series_visit_on_days(uuid,uuid,date,date,int,text,int[]) from public,anon,authenticated;

create or replace function tnc_private.next_series_visit(cid uuid,sid uuid,first_day date,last_day date,mask int,region text,month_day int)
returns date language sql stable set search_path='' as $$
  select tnc_private.next_series_visit_on_days(cid,sid,first_day,last_day,mask,region,
    case when month_day is not null then array[month_day] end);
$$;

create or replace function tnc_private.next_series_visit(cid uuid,sid uuid,first_day date,last_day date,mask int,region text)
returns date language sql stable set search_path='' as $$
  select tnc_private.next_series_visit_on_days(cid,sid,first_day,last_day,mask,region,
    (select tnc_private.series_month_days(s.month_day,s.extra_month_days)
       from tnc_private.job_series s where s.company_id=cid and s.id=sid));
$$;

CREATE OR REPLACE FUNCTION tnc_private.scheduled_jobs(cid uuid, target date)
 RETURNS jsonb
 LANGUAGE sql
 STABLE STRICT
 SET search_path TO ''
AS $function$
  with series as materialized (
    select s.*,coalesce(tnc_private.payroll_holidays(extract(year from target)::int,s.holiday_region),'{}') holidays,
      jsonb_build_object('id',s.id,'orderId',coalesce(s.order_id,s.id),'start',s.starts_on,'end',s.ends_on,'weekMask',s.week_mask,'monthDay',s.month_day,'monthDays',tnc_private.series_month_days(s.month_day,s.extra_month_days),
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
    where tnc_private.series_matches_days(s.week_mask,tnc_private.series_month_days(s.month_day,s.extra_month_days),target+n) and not (target+n=any(s.holidays))
      and not exists(select 1 from tnc_private.jobs j where j.company_id=cid
        and j.series_id=s.id and j.service_day=target+n)
  ), priced as (
    select v.*,s.rule,case when s.revenue_mode in ('monthly','once') then
        case when (s.revenue_mode='once' and v.service_day=s.once_due) or
          (s.revenue_mode='monthly' and v.service_day=min(v.service_day) filter(where s.revenue_mode='monthly' or v.service_day=s.once_due) over(partition by coalesce(s.order_id,s.id)))
        then s.plan->'revenue' else '0'::jsonb end end as fee
    from visits v left join series s on s.id=v.series_id
  )
  select coalesce(jsonb_agg(jsonb_build_object('id',id,'site',site,'task',task,'date',service_day,
    'plan',case when fee is null then plan else jsonb_set(plan,'{revenue}',fee) end,
    'actual',case when fee is null then actual else jsonb_set(actual-'contractRevenueOverride','{revenue}',
      coalesce(actual->'contractRevenueOverride',fee)) end,'version',revision)
    || case when rule is null then '{}'::jsonb else jsonb_build_object('series',rule) end
    order by service_day,site,id),'[]'::jsonb) from priced;
$function$;

CREATE OR REPLACE FUNCTION tnc_private.jobs_workspace_base(p_company_id uuid, p_action jsonb, p_month text)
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
  starts date; ends date; mask int; calendar_days int[];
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
      calendar_days := tnc_private.read_month_days(p_action->'rule');
      if calendar_days is not null then
        mask := 127;
      else
        mask := tnc_private.job_number(p_action#>'{rule,weekMask}',1,127,0)::int;
      end if;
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
      service_date := tnc_private.next_series_visit_on_days(cid,null,starts,ends,mask,holiday_region_code,calendar_days);
      if rid is null or rev<>0 or service_date is null or starts is null or starts<month_start
        or service_date is distinct from (body->>'date')::date
        or service_date>date '9999-12-31' or ends<service_date or ends>date '9999-12-31'
        or coalesce(length(btrim(body->>'site')),0) not between 1 and 160
        or coalesce(length(btrim(body->>'task')),0) not between 1 and 160 then
        raise exception 'Bitte Startdatum, Wiederholung, Enddatum und Einsatzdaten prüfen.';
      end if;
      cal := tnc_private.payroll_calendar(cid,extract(year from service_date)::int);
      cost_data := tnc_private.staff_job_estimate(cid,body->'plan',null,null,cal,body->>'site');
      insert into tnc_private.job_series(company_id,id,starts_on,ends_on,week_mask,month_day,extra_month_days,site,task,plan,holiday_region,revenue_mode,once_due)
        values(cid,rid,starts,ends,mask,calendar_days[1],coalesce(calendar_days[2:31],'{}'),btrim(body->>'site'),btrim(body->>'task'),cost_data,holiday_region_code,billing,
          case when billing='once' then service_date end)
        on conflict (company_id,id) do nothing;
      if not found and not exists (select 1 from tnc_private.job_series s where s.company_id=cid and s.id=rid
        and s.starts_on=starts and s.ends_on is not distinct from ends and s.week_mask=mask and tnc_private.series_month_days(s.month_day,s.extra_month_days) is not distinct from calendar_days and s.revision=1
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
          and tnc_private.series_matches_days(s.week_mask,tnc_private.series_month_days(s.month_day,s.extra_month_days),service_date)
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
            or not tnc_private.series_matches_days(series.week_mask,tnc_private.series_month_days(series.month_day,series.extra_month_days),service_date)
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

CREATE OR REPLACE FUNCTION tnc_private.jobs_workspace(p_company_id uuid, p_action jsonb, p_month text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  cid constant uuid := p_company_id;
  today constant date := (statement_timestamp() at time zone 'Europe/Berlin')::date;
  op text := p_action->>'kind';
  src tnc_private.job_series%rowtype;
  root uuid; successor uuid; effective date; finish date; next_start date; first_visit date;
  pending_cancellations date[]; changed jsonb; result jsonb; version int;
  source_id uuid; original_day date;
begin
  if op in ('reviseOrder','stopOrder','endSeries','plan','cancel','series') then
    if auth.uid() is null or public.tnc_admin_role() is not null or not exists(
      select from public.company_members where company_id=cid and user_id=auth.uid() and role='leitung'
    ) then raise exception 'Keine Berechtigung.' using errcode='42501'; end if;
  end if;
  if op in ('reviseOrder','stopOrder','endSeries') then
    if octet_length(p_action::text)>524288 then raise exception 'Zu viele Daten.'; end if;
    perform pg_advisory_xact_lock(hashtextextended('tnc-jobs:'||cid::text,0));
    effective := (p_action->>'from')::date;
    source_id := (p_action->>'id')::uuid;
    select * into src from tnc_private.job_series where company_id=cid and id=source_id;
    if not found then raise exception 'Auftrag nicht gefunden.'; end if;
    root := coalesce(src.order_id,src.id);
    select order_revision into version from tnc_private.job_series where company_id=cid and id=root;
    if (case when op='endSeries' then src.revision else version end)
      <>tnc_private.job_number(p_action->'version',1,2147483646,0)
      then raise exception 'Der Auftrag wurde zwischenzeitlich geändert. Bitte neu laden.'; end if;
    if effective is null or effective<today or effective<src.starts_on or effective>date '9999-12-31'
      or effective>src.ends_on then raise exception 'Bitte ein Datum ab heute innerhalb der Auftragslaufzeit wählen.'; end if;
    if exists(select from tnc_private.jobs j join tnc_private.job_series s
      on (s.company_id,s.id)=(j.company_id,j.series_id) where j.company_id=cid and coalesce(s.order_id,s.id)=root
      and (op<>'reviseOrder' or s.id=src.id) and j.service_day>=effective and j.actual is not null)
      then raise exception 'Für diesen Zeitraum sind Ist-Werte erfasst. Bitte ein späteres Datum wählen.'; end if;
    if op='reviseOrder' then
      if cardinality(src.extra_month_days)>0 and p_action#>>'{rule,monthDay}' is not null and p_action#>>'{rule,monthDays}' is null
        then raise exception 'Bitte die Seite neu laden, um alle Monatstage dieses Auftrags zu bearbeiten.'; end if;
      successor := (p_action#>>'{job,id}')::uuid;
      finish := (p_action#>>'{rule,end}')::date;
      if (p_action#>>'{rule,start}')::date is distinct from effective or successor is null or exists(
        select from tnc_private.job_series where company_id=cid and id=successor)
        then raise exception 'Ungültige Auftragsänderung. Bitte neu laden.'; end if;
      select min(starts_on) into next_start from tnc_private.job_series where company_id=cid
        and coalesce(order_id,id)=root and starts_on>effective and (ends_on is null or ends_on>=starts_on);
      if next_start is not null and (finish is null or finish>=next_start)
        then raise exception 'Für diesen Zeitraum ist bereits eine spätere Auftragsänderung geplant.'; end if;
      select array_agg(service_day) into pending_cancellations from tnc_private.jobs where company_id=cid
        and series_id=src.id and cancelled and service_day>=effective and (src.ends_on is null or service_day<=src.ends_on);
      -- Reuse the canonical creation path, including the employee and rate checks.
      perform tnc_private.jobs_workspace_base(cid,jsonb_build_object('kind','series','job',p_action->'job','rule',p_action->'rule'),p_month);
      update tnc_private.job_series set order_id=root where company_id=cid and id=successor;
      insert into tnc_private.jobs(company_id,id,series_id,service_day,site,task,plan,cancelled)
        select cid,tnc_private.series_occurrence_id(successor,d),successor,d,s.site,s.task,s.plan,true
          from tnc_private.job_series s cross join unnest(pending_cancellations) d
          where s.company_id=cid and s.id=successor and d>=s.starts_on and (s.ends_on is null or d<=s.ends_on);
      select tnc_private.next_series_visit(cid,s.id,effective,s.ends_on,s.week_mask,s.holiday_region)
        into first_visit from tnc_private.job_series s where s.company_id=cid and s.id=successor;
      if first_visit is null then raise exception 'Im gewählten Zeitraum verbleibt kein offener Termin.'; end if;
    end if;
    -- Ending on the day before the effective date also works for an ordinary weekday,
    -- a holiday, or a date before the very first scheduled occurrence.
    update tnc_private.jobs j set cancelled=true,revision=j.revision+1
      from tnc_private.job_series s where s.company_id=cid and j.company_id=cid and j.series_id=s.id
        and coalesce(s.order_id,s.id)=root and s.id is distinct from successor and (op<>'reviseOrder' or s.id=src.id)
        and j.service_day>=effective and not j.cancelled;
    update tnc_private.job_series s set ends_on=least(effective-1,coalesce(s.ends_on,effective-1)),revision=s.revision+1
      where s.company_id=cid and coalesce(s.order_id,s.id)=root and s.id is distinct from successor
        and (op<>'reviseOrder' or s.id=src.id) and (s.ends_on is null or s.ends_on>=effective);
    update tnc_private.job_series set order_revision=order_revision+1 where company_id=cid and id=root;
    perform tnc_private.order_once_fees(cid,root,effective);
    result := tnc_private.jobs_workspace_base(cid,null,p_month) || jsonb_build_object('changedOrderId',root);
    if successor is not null then
      select tnc_private.work_hour_warnings(cid,jsonb_build_object('start',first_visit,'end',s.ends_on,'weekMask',s.week_mask,'monthDay',s.month_day,'monthDays',tnc_private.series_month_days(s.month_day,s.extra_month_days),
        'region',s.holiday_region,'excludeSeries',s.id,'labor',s.plan->'labor')) into changed
        from tnc_private.job_series s where s.company_id=cid and s.id=successor;
      result := result || jsonb_build_object('workHourWarnings',changed);
    end if;
  else
    if op in ('plan','cancel','series') then
      -- Lock before checking the original date so a concurrent move cannot bypass the cutoff.
      perform pg_advisory_xact_lock(hashtextextended('tnc-jobs:'||cid::text,0));
      if op='plan' or op='cancel' then
        select j.service_day into original_day from tnc_private.jobs j where j.company_id=cid
          and j.id=coalesce(p_action#>>'{job,id}',p_action->>'id')::uuid;
      end if;
      if original_day<today or (coalesce(p_action#>>'{rule,start}',p_action#>>'{job,date}',p_action->>'date'))::date<today then
        raise exception 'Vergangene Einsätze können nicht umgeplant werden.'; end if;
    end if;
    result := tnc_private.jobs_workspace_base(cid,p_action,p_month);
    if op='cancel' and p_action#>>'{series,id}' is not null then
      select coalesce(s.order_id,s.id) into root from tnc_private.job_series s where s.company_id=cid and s.id=(p_action#>>'{series,id}')::uuid;
      perform tnc_private.order_once_fees(cid,root,(p_action->>'date')::date);
      result := tnc_private.jobs_workspace_base(cid,null,p_month);
    end if;
  end if;
  if jsonb_array_length(result->'jobs')>0 then
    select coalesce(jsonb_agg(jsonb_build_object('id',s.id,'orderId',r.id,'version',r.order_revision,
      'start',s.starts_on,'end',s.ends_on,'weekMask',s.week_mask,'monthDay',s.month_day,'monthDays',tnc_private.series_month_days(s.month_day,s.extra_month_days),'region',s.holiday_region,'skipHolidays',s.holiday_region is not null,
      'revenueMode',s.revenue_mode,'site',s.site,'task',s.task,'plan',s.plan) order by s.starts_on),'[]'::jsonb)
      into changed from tnc_private.job_series s join tnc_private.job_series r on r.company_id=s.company_id and r.id=coalesce(s.order_id,s.id)
      where s.company_id=cid and (s.ends_on is null or s.ends_on>=s.starts_on) and r.id in (
        select distinct (j#>>'{series,orderId}')::uuid from jsonb_array_elements(result->'jobs') j);
    result := result || jsonb_build_object('orderSchedules',changed);
  end if;
  return result;
end;
$function$;

CREATE OR REPLACE FUNCTION public.tnc_jobs_workspace(p_company_id uuid, p_action jsonb DEFAULT NULL::jsonb, p_month text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare
  result jsonb; saved jsonb; rule jsonb; request jsonb; reports jsonb;
  op text := p_action->>'kind';
begin
  result := tnc_private.jobs_workspace(p_company_id,p_action,p_month);
  if op in ('plan','actual','series') then
    select j into strict saved from jsonb_array_elements(result->'jobs') j
    where case when op='series' then j#>>'{series,id}'=p_action#>>'{job,id}' and j->>'date'=p_action#>>'{job,date}'
      else j->>'id'=p_action#>>'{job,id}' end;
    rule := saved->'series';
    request := case when op='series' then jsonb_build_object('start',saved->'date','end',rule->'end',
      'weekMask',rule->'weekMask','monthDays',rule->'monthDays','region',rule->'region','excludeSeries',rule->'id')
      else jsonb_build_object('start',saved->'date','end',saved->'date','weekMask',127,'excludeJob',saved->'id') end;
    request := request || jsonb_build_object('labor',case when op='actual' then saved#>'{actual,labor}' else saved#>'{plan,labor}' end);
    reports := tnc_private.work_hour_warnings(p_company_id,request);
    result := result || jsonb_build_object('workHourWarnings',reports);
  end if;
  return result;
end;
$function$;

CREATE OR REPLACE FUNCTION tnc_private.work_hour_warnings(cid uuid, draft jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  starts date; until_day date; mask int; region text; omit_job uuid; omit_series uuid;
  person jsonb; worker uuid; caption text; proposed numeric; other numeric;
  span record; assignment record; d date; found_day boolean;
  calendar_days int[]; weekday int; dom int; last_day boolean; known numeric;
  weekly_hours numeric[]; monthly_hours numeric[]; weekly_max numeric; monthly_max numeric;
  warnings jsonb := '[]';
begin
  if auth.uid() is null or public.tnc_admin_role() is not null or not exists (
    select from public.company_members cm where cm.company_id=cid and cm.user_id=auth.uid() and cm.role='leitung'
  ) then raise exception 'Keine Berechtigung.' using errcode='42501'; end if;
  if octet_length(draft::text)>524288 or jsonb_typeof(draft->'labor') is distinct from 'array'
    or jsonb_array_length(draft->'labor')>100 then raise exception 'Ungültige Arbeitszeitangaben.'; end if;
  starts := (draft->>'start')::date;
  until_day := coalesce((draft->>'end')::date,date '9999-12-31');
  calendar_days := tnc_private.read_month_days(draft);
  if calendar_days is null then
    mask := tnc_private.job_number(draft->'weekMask',1,127,0)::int;
  else
    mask := 127;
  end if;
  region := draft->>'region'; omit_job := (draft->>'excludeJob')::uuid; omit_series := (draft->>'excludeSeries')::uuid;
  if starts is null or starts<date '0001-01-01' or until_day<starts or until_day>date '9999-12-31'
    then raise exception 'Ungültiger Zeitraum.'; end if;
  for person in select value from jsonb_array_elements(draft->'labor') loop
    worker := (person->>'employeeId')::uuid;
    proposed := tnc_private.job_number(person->'hours',0.01,24);
    select full_name into caption from tnc_private.job_staff where company_id=cid and id=worker;
    if not found then continue; end if;
    found_day := false;
    -- Isolate changes of template and all stored exception days. On each remaining
    -- interval the same templates apply, independent of month length and weekday.
    for span in
      with templates as materialized (
        select s.id,s.starts_on,s.ends_on from tnc_private.job_series s
        where s.company_id=cid and s.id is distinct from omit_series and s.starts_on<=until_day
          and (s.ends_on is null or s.ends_on>=starts) and (s.week_mask & mask)<>0
          and s.plan->'labor' @> jsonb_build_array(jsonb_build_object('employeeId',worker))
      ), exceptions as (
        select j.service_day from tnc_private.jobs j where j.company_id=cid and j.service_day between starts and until_day
          and (j.series_id in (select id from templates) or
            (not j.cancelled and coalesce(j.actual,j.plan)->'labor' @> jsonb_build_array(jsonb_build_object('employeeId',worker))))
      ), boundaries(day) as (
        select starts union select starts_on from templates union select ends_on+1 from templates
        union select service_day from exceptions union select service_day+1 from exceptions
      )
      select day as lo,coalesce(lead(day) over(order by day)-1,until_day) as hi
      from boundaries where day between starts and until_day order by day
    loop
      -- A weekday can coincide with a fixed date and with month end. Compute an
      -- upper bound so unbounded non-conflicting schedules never expand year by year.
      weekly_hours := array_fill(0::numeric,array[7]);
      monthly_hours := array_fill(0::numeric,array[32],array[0]);
      for assignment in
        select s.week_mask,tnc_private.series_month_days(s.month_day,s.extra_month_days) as days,(l->>'hours')::numeric as hours from tnc_private.job_series s
          cross join lateral jsonb_array_elements(s.plan->'labor') l
          where s.company_id=cid and s.id is distinct from omit_series and s.starts_on<=span.lo
            and (s.ends_on is null or s.ends_on>=span.lo) and l->>'employeeId'=worker::text
      loop
        if assignment.days is null then
          for weekday in 1..7 loop
            if (assignment.week_mask & (1 << (weekday-1)))<>0 then
              weekly_hours[weekday] := weekly_hours[weekday]+assignment.hours;
            end if;
          end loop;
        else
          foreach dom in array assignment.days loop
            monthly_hours[dom] := monthly_hours[dom]+assignment.hours;
          end loop;
        end if;
      end loop;
      select coalesce(sum((l->>'hours')::numeric),0) into known
        from tnc_private.jobs j cross join lateral jsonb_array_elements(coalesce(j.actual,j.plan)->'labor') l
        where j.company_id=cid and j.service_day=span.lo and not j.cancelled and j.id is distinct from omit_job
          and (omit_series is null or j.series_id is distinct from omit_series) and l->>'employeeId'=worker::text;
      select max(weekly_hours[w]) into weekly_max from generate_series(1,7) w where (mask & (1 << (w-1)))<>0;
      select max(monthly_hours[n]+case when n>=28 then monthly_hours[0] else 0 end)
        into monthly_max from generate_series(1,31) n where calendar_days is null or n=any(calendar_days) or (calendar_days[1]=0 and n>=28);
      if proposed+known+weekly_max+monthly_max<=10 then continue; end if;
      d := span.lo;
      while d<=span.hi loop
        weekday := extract(isodow from d)::int;
        dom := extract(day from d)::int;
        last_day := extract(day from d+1)=1;
        if tnc_private.series_matches_days(mask,calendar_days,d)
          and proposed+known+weekly_hours[weekday]+monthly_hours[dom]+(case when last_day then monthly_hours[0] else 0 end)>10
          and not exists(select from tnc_private.jobs j where j.company_id=cid and j.series_id=omit_series and j.service_day=d and j.cancelled)
        then
          with contributions as (
            select (l->>'hours')::numeric as hrs,true as scheduled
            from tnc_private.jobs j cross join lateral jsonb_array_elements(coalesce(j.actual,j.plan)->'labor') l
            where j.company_id=cid and j.service_day=d and not j.cancelled and j.id is distinct from omit_job
              and (omit_series is null or j.series_id is distinct from omit_series) and l->>'employeeId'=worker::text
            union all
            select (l->>'hours')::numeric, s.holiday_region is null or
              not(d=any(tnc_private.payroll_holidays(extract(year from d)::int,s.holiday_region)))
            from tnc_private.job_series s cross join lateral jsonb_array_elements(s.plan->'labor') l
            where s.company_id=cid and s.starts_on<=d and (s.ends_on is null or s.ends_on>=d)
              and tnc_private.series_matches_days(s.week_mask,tnc_private.series_month_days(s.month_day,s.extra_month_days),d) and s.id is distinct from omit_series and l->>'employeeId'=worker::text
              and (omit_job is null or tnc_private.series_occurrence_id(s.id,d)<>omit_job)
              and not exists(select from tnc_private.jobs j where j.company_id=cid and j.series_id=s.id and j.service_day=d)
          )
          select coalesce(sum(hrs) filter(where scheduled),0) into other from contributions;
          if proposed+other>10 and (region is null or not(d=any(tnc_private.payroll_holidays(extract(year from d)::int,region)))) then
            warnings := warnings || jsonb_build_object('employeeId',worker,'name',caption,'date',d,
              'hours',proposed,'otherHours',other,'total',proposed+other);
            found_day := true;
            exit;
          end if;
        end if;
        d := d+1;
      end loop;
      exit when found_day;
    end loop;
  end loop;
  return warnings;
end;
$function$;

notify pgrst,'reload schema';
