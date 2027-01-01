-- A series stores a checked per-visit plan. Weekly occurrences are projected for
-- the requested month. An individual row is needed only for changes or actuals.
create table tnc_private.job_series (
  company_id uuid not null references public.companies(id) on delete cascade,
  id uuid not null,
  starts_on date not null,
  ends_on date,
  week_mask smallint not null check (week_mask between 1 and 127),
  site text not null,
  task text not null,
  plan jsonb not null,
  revision integer not null default 1,
  primary key (company_id,id)
);
alter table tnc_private.job_series enable row level security;
revoke all on tnc_private.job_series from public, anon, authenticated;
alter table tnc_private.jobs add column series_id uuid,
  add foreign key (company_id,series_id) references tnc_private.job_series(company_id,id);
create unique index jobs_series_occurrence on tnc_private.jobs(company_id,series_id,service_day)
  where series_id is not null;

create function tnc_private.series_occurrence_id(series_id uuid, day date)
returns uuid language sql immutable strict set search_path = '' as $$
  select md5(series_id::text || ':' || (day - date '2000-01-01')::text)::uuid;
$$;

create function tnc_private.series_weekday(mask int, day date)
returns boolean language sql immutable strict set search_path = '' as $$
  select (mask & (1 << (extract(isodow from day)::int - 1))) <> 0;
$$;

create function tnc_private.scheduled_jobs(cid uuid, target date)
returns jsonb language sql stable strict set search_path = '' as $$
  with series as materialized (
    select s.*,jsonb_build_object('id',s.id,'start',s.starts_on,'end',s.ends_on,
      'weekMask',s.week_mask,'version',s.revision) as rule
    from tnc_private.job_series s where s.company_id=cid
  ), visits as (
    select j.id,j.site,j.task,j.service_day,j.plan,j.actual,j.revision,s.rule
    from tnc_private.jobs j left join series s on s.id=j.series_id
    where j.company_id=cid and not j.cancelled and j.service_day>=target
      and j.service_day<(target + interval '1 month')::date
    union all
    select tnc_private.series_occurrence_id(s.id,target+n),s.site,s.task,target+n,s.plan,null::jsonb,1,s.rule
    from series s cross join lateral generate_series(greatest(0,s.starts_on-target),
      least((target + interval '1 month')::date-1-target,coalesce(s.ends_on-target,31))) n
    where tnc_private.series_weekday(s.week_mask,target+n)
      and not exists(select 1 from tnc_private.jobs j where j.company_id=cid
        and j.series_id=s.id and j.service_day=target+n)
  )
  select coalesce(jsonb_agg(jsonb_build_object('id',id,'site',site,'task',task,'date',service_day,
    'plan',plan,'actual',actual,'version',revision) ||
    case when rule is null then '{}'::jsonb else jsonb_build_object('series',rule) end
    order by service_day,site,id),'[]'::jsonb) from visits;
$$;

revoke all on function tnc_private.series_occurrence_id(uuid,date),
  tnc_private.series_weekday(int,date),tnc_private.scheduled_jobs(uuid,date)
  from public,anon,authenticated;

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
      select min(starts+n) into service_date from generate_series(0,6) n
        where tnc_private.series_weekday(mask,starts+n);
      if rid is null or rev<>0 or starts is null or starts<month_start
        or service_date is distinct from (body->>'date')::date
        or service_date>date '9999-12-31' or ends<service_date or ends>date '9999-12-31'
        or coalesce(length(btrim(body->>'site')),0) not between 1 and 160
        or coalesce(length(btrim(body->>'task')),0) not between 1 and 160 then
        raise exception 'Bitte Startdatum, Wochentage, Enddatum und Einsatzdaten prüfen.';
      end if;
      cal := tnc_private.payroll_calendar(cid,extract(year from service_date)::int);
      cost_data := tnc_private.staff_job_estimate(cid,body->'plan',null,null,cal,body->>'site');
      insert into tnc_private.job_series(company_id,id,starts_on,ends_on,week_mask,site,task,plan)
        values(cid,rid,starts,ends,mask,btrim(body->>'site'),btrim(body->>'task'),cost_data)
        on conflict (company_id,id) do nothing;
      if not found and not exists (select 1 from tnc_private.job_series s where s.company_id=cid and s.id=rid
        and s.starts_on=starts and s.ends_on is not distinct from ends and s.week_mask=mask and s.revision=1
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
          and tnc_private.series_weekday(s.week_mask,service_date);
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
    'jobs',case when target >= month_start - interval '13 months' then tnc_private.scheduled_jobs(cid,target) else '[]'::jsonb end
  );
end;
$function$;
-- Remove expired rules once their last month and any saved exceptions have aged out.
select cron.schedule('tnc-job-series-retention','20 22,23 * * *', $cleanup$
  delete from tnc_private.job_series s
  where s.ends_on<(date_trunc('month',now() at time zone 'Europe/Berlin')-interval '13 months')::date
    and not exists(select 1 from tnc_private.jobs j where j.company_id=s.company_id and j.series_id=s.id)
$cleanup$);
notify pgrst,'reload schema';
