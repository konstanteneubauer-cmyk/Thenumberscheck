-- Each saved change starts a new period of the same order. Past visits retain their plan and rate.
alter table tnc_private.job_series
  add column order_id uuid,
  add column order_revision integer not null default 1,
  add foreign key(company_id,order_id) references tnc_private.job_series(company_id,id);
create index job_series_order_period on tnc_private.job_series(company_id,(coalesce(order_id,id)),starts_on);

create or replace function tnc_private.scheduled_jobs(cid uuid, target date)
returns jsonb language sql stable strict set search_path='' as $$
  with series as materialized (
    select s.*,coalesce(tnc_private.payroll_holidays(extract(year from target)::int,s.holiday_region),'{}') holidays,
      jsonb_build_object('id',s.id,'orderId',coalesce(s.order_id,s.id),'start',s.starts_on,'end',s.ends_on,'weekMask',s.week_mask,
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
$$;

-- Allocate a single fee across revisions. An already billed month keeps its original fee.
create function tnc_private.order_once_fees(cid uuid,root uuid,cutoff date)
returns void language plpgsql set search_path='' as $$
declare segment record; paid boolean; due date; next_month date;
begin
  select exists(select from tnc_private.job_series s where s.company_id=cid and coalesce(s.order_id,s.id)=root
    and s.once_due>=s.starts_on and s.once_due<cutoff and (s.ends_on is null or s.once_due<=s.ends_on)) into paid;
  for segment in select s.* from tnc_private.job_series s where s.company_id=cid and coalesce(s.order_id,s.id)=root
    and s.revenue_mode='once' and (s.ends_on is null or s.ends_on>=greatest(s.starts_on,cutoff))
    and (s.once_due is null or s.once_due>=cutoff) order by s.starts_on loop
    due := null;
    if not paid then
      due := tnc_private.next_series_visit(cid,segment.id,greatest(segment.starts_on,cutoff),segment.ends_on,segment.week_mask,segment.holiday_region);
      if due is not null and exists(select from jsonb_array_elements(tnc_private.scheduled_jobs(cid,date_trunc('month',due)::date)) j
        where j#>>'{series,orderId}'=root::text and j#>>'{series,revenueMode}'='monthly' and (j->>'date')::date<due) then
        next_month := (date_trunc('month',due)+interval '1 month')::date;
        due := tnc_private.next_series_visit(cid,segment.id,next_month,segment.ends_on,segment.week_mask,segment.holiday_region);
      end if;
      paid := due is not null;
    end if;
    update tnc_private.job_series set once_due=due where company_id=cid and id=segment.id and once_due is distinct from due;
  end loop;
end;
$$;
revoke all on function tnc_private.order_once_fees(uuid,uuid,date) from public,anon,authenticated;

-- The original worker continues to validate all rates, permissions, locks, estimates and holidays.
alter function tnc_private.jobs_workspace(uuid,jsonb,text) rename to jobs_workspace_base;
revoke all on function tnc_private.jobs_workspace_base(uuid,jsonb,text) from public,anon,authenticated;

create function tnc_private.jobs_workspace(p_company_id uuid,p_action jsonb,p_month text)
returns jsonb language plpgsql security definer set search_path='' as $$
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
      select tnc_private.work_hour_warnings(cid,jsonb_build_object('start',first_visit,'end',s.ends_on,'weekMask',s.week_mask,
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
      'start',s.starts_on,'end',s.ends_on,'weekMask',s.week_mask,'region',s.holiday_region,'skipHolidays',s.holiday_region is not null,
      'revenueMode',s.revenue_mode,'site',s.site,'task',s.task,'plan',s.plan) order by s.starts_on),'[]'::jsonb)
      into changed from tnc_private.job_series s join tnc_private.job_series r on r.company_id=s.company_id and r.id=coalesce(s.order_id,s.id)
      where s.company_id=cid and (s.ends_on is null or s.ends_on>=s.starts_on) and r.id in (
        select distinct (j#>>'{series,orderId}')::uuid from jsonb_array_elements(result->'jobs') j);
    result := result || jsonb_build_object('orderSchedules',changed);
  end if;
  return result;
end;
$$;
revoke all on function tnc_private.jobs_workspace(uuid,jsonb,text) from public,anon,authenticated;
grant execute on function tnc_private.jobs_workspace(uuid,jsonb,text) to authenticated;
notify pgrst,'reload schema';
