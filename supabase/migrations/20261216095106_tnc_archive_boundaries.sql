-- Correct the one-time cutover and compact closed months. A report's own
-- readings, legacy day-one closings and business configuration stay immutable.
set local lock_timeout = '5s';
lock table public.readings, tnc_private.month_archives in share row exclusive mode;

-- Only the transition month can have a frozen day-one meter reading in
-- its predecessor. Protect that day on both sides of date/series edits.
create function tnc_private.guard_cutover() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  m date := tnc_private.berlin_month();
  prev date := (m-interval '1 month')::date;
  prior_branch uuid;
  prior_kind text;
  next_branch uuid;
  next_kind text;
begin
  if (select bridge_from from tnc_private.month_cutover) = m + interval '1 month' then
    if tg_op <> 'INSERT' and old.reading_type in ('strom','wasser')
       and (old.recorded_at at time zone 'Europe/Berlin')::date = m then
      prior_branch := old.branch_id;
      prior_kind := old.reading_type;
    end if;
    if tg_op <> 'DELETE' and new.reading_type in ('strom','wasser')
       and (new.recorded_at at time zone 'Europe/Berlin')::date = m then
      next_branch := new.branch_id;
      next_kind := new.reading_type;
    end if;
    if (prior_branch is not null or next_branch is not null) and exists (
      select from tnc_private.month_archives a
      cross join lateral jsonb_array_elements(a.payload->'readings') point
      where a.period=prev and a.payload->>'legacy'='true'
        and (point->>'branch_id',point->>'reading_type') in
          ((prior_branch::text,prior_kind),(next_branch::text,next_kind))
        and (point->>'recorded_at')::timestamptz >= prev::timestamp at time zone 'Europe/Berlin'
    ) then
      raise exception 'Abschlussstand gesperrt. Dieser Ablesetag gehört zum festgeschriebenen Monatsübergang.';
    end if;
  end if;
  if tg_op='DELETE' then return old; end if;
  return new;
end
$$;
revoke all on function tnc_private.guard_cutover() from public, anon, authenticated, service_role;
create trigger tnc_01_cutover before insert or update or delete on public.readings
  for each row execute function tnc_private.guard_cutover();

-- Each period owns its observations. Derive the preceding context from
-- immutable earlier periods, never from mutable readings or current prices.
-- Refuse compaction if an older observation has no identical owning copy.
do $$
begin
  if exists (
    with pts as (
      select company_id,period,p, date_trunc('month',(p->>'recorded_at')::timestamptz
        at time zone 'Europe/Berlin')::date as own
      from tnc_private.month_archives a, jsonb_array_elements(payload->'readings') p
    )
    select from pts a where a.own<a.period and not exists
      (select from pts b where b.company_id=a.company_id and b.period=a.own
       and b.p->>'id'=a.p->>'id' and b.p=a.p)
  ) then raise exception 'Archiv enthält abweichende oder fehlende Ausgangswerte'; end if;
end
$$;
-- Roll the normal-use baseline forward when its source month expires.
-- Mirrors readingDetails: civil days for stock windows, elapsed milliseconds
-- for daily rates. Keep at most six unflagged rates and one opening balance.
create function tnc_private.advance_rates(seed jsonb, points jsonb)
returns jsonb language plpgsql set search_path = '' as $$
declare
  result jsonb[] := '{}';
  series record;
  obs jsonb;
  stock boolean;
  rates float8[];
  drops jsonb;
  opening jsonb;
  rollback_month text;
  at_time timestamptz;
  prior_time timestamptz;
  d date;
  prior_d date;
  delta numeric;
  daily float8;
  peak float8;
begin
  for series in
    with data as (
      select p->>'branch_id' as branch, p->>'reading_type' as kind,
        coalesce(p->>'material_id','') as article,
        date_trunc('milliseconds',(p->>'recorded_at')::timestamptz) as instant, p
      from jsonb_array_elements(points) p
    ), batches as (
      select branch, kind, article, instant,
        case when count(distinct (p->'value',p->>'unit')) = 1
          then (array_agg(p))[1] else '{"conflict":true}'::jsonb end as point
      from data group by branch, kind, article, instant
    ), grouped as (
      select branch, kind, article, jsonb_agg(point order by instant) as observations
      from batches group by branch, kind, article
    ), carried as (
      select s->>'branch_id' as branch, s->>'reading_type' as kind,
        coalesce(s->>'material_id','') as article, s as state
      from jsonb_array_elements(seed) s
    )
    select * from grouped full join carried using(branch,kind,article)
    order by branch,kind,article
  loop
    if series.observations is null then
      result := array_append(result,series.state);
      continue;
    end if;
    stock := series.kind='betriebsmittel';
    opening := series.state->'last';
    rollback_month := series.state->>'monthBeforeDrop';
    rates := array(select n::float8 from jsonb_array_elements_text(series.state->'rates') n);
    drops := coalesce(series.state->'stockRates','[]'::jsonb);
    for obs in select value from jsonb_array_elements(series.observations) loop
      -- A conflicting timestamp breaks the interval. Keep the meter's
      -- normal rates but reset any stock sequence, including on repackaging.
      if obs ? 'conflict' or (obs->>'value')::numeric < 0
         or (stock and (obs->>'unit'='' or obs->'valid_unit'='false'::jsonb))
         or (not stock and obs->>'unit' <> case when series.kind='strom' then 'kWh' else 'm³' end)
      then
        opening := null;
        rollback_month := null;
        drops := '[]';
        continue;
      end if;
      at_time := date_trunc('milliseconds',(obs->>'recorded_at')::timestamptz);
      d := (at_time at time zone 'Europe/Berlin')::date;
      if stock and opening->>'unit' <> obs->>'unit' then
        opening := null;
        drops := '[]';
      end if;
      if opening is not null then
        prior_time := date_trunc('milliseconds',(opening->>'recorded_at')::timestamptz);
        prior_d := (prior_time at time zone 'Europe/Berlin')::date;
        delta := (obs->>'value')::numeric - (opening->>'value')::numeric;
        if stock then
          if d-prior_d between 4 and 28 and delta < 0 and (obs->>'value')::numeric > 0 then
            select coalesce(jsonb_agg(r order by idx),'[]'), max((r->>'daily')::float8)
              into drops, peak
              from jsonb_array_elements(drops) with ordinality as x(r,idx)
              where d-(r->>'endDay')::date <= 90;
            daily := -delta::float8 / ((extract(epoch from at_time-prior_time)*1000)::float8 / 86400000);
            if not (jsonb_array_length(drops)>=3 and peak>0 and -delta>=2 and daily>peak*1.35+1e-10) then
              drops := drops || jsonb_build_object('endDay',to_char(d,'YYYY-MM-DD'),'daily',daily);
              if jsonb_array_length(drops)>6 then drops := drops - 0; end if;
            end if;
          end if;
        else
          if delta>=0 and d<>prior_d and (rollback_month is null or rollback_month=to_char(d,'YYYY-MM')) then
            daily := delta::float8 / ((extract(epoch from at_time-prior_time)*1000)::float8 / 86400000);
            select max(r) into peak from unnest(rates) r;
            if not (cardinality(rates)>=3 and peak>0 and daily>peak*1.35+1e-10) then
              rates := array_append(rates,daily);
              if cardinality(rates)>6 then rates := rates[2:7]; end if;
            end if;
          end if;
          rollback_month := case when delta<0 then to_char(prior_d,'YYYY-MM') end;
        end if;
      end if;
      opening := jsonb_build_object('recorded_at',obs->>'recorded_at','unit',obs->>'unit','value',obs->'value');
    end loop;
    result := array_append(result,
      jsonb_build_object('branch_id',series.branch,'reading_type',series.kind,
                         'material_id',nullif(series.article,''))
      || case when stock then jsonb_build_object('stockRates',drops)
              else jsonb_build_object('rates',rates) end
      || jsonb_strip_nulls(jsonb_build_object('last',opening,'monthBeforeDrop',rollback_month)));
  end loop;
  return to_jsonb(result);
end
$$;
revoke all on function tnc_private.advance_rates(jsonb,jsonb)
  from public, anon, authenticated, service_role;

-- Imported closes used a shorter historical window. Preserve the actual
-- normal rates that were used then, without duplicating previous observations.
alter table tnc_private.month_archives add column initial_rates jsonb;
update tnc_private.month_archives a
set initial_rates = (
  select coalesce(jsonb_agg((s-'last') || jsonb_build_object('hasLast',s?'last')),'[]')
  from jsonb_array_elements(tnc_private.advance_rates('[]',(
    select coalesce(jsonb_agg(p),'[]')
    from jsonb_array_elements(a.payload->'readings') p
    where (p->>'recorded_at')::timestamptz < a.period::timestamp at time zone 'Europe/Berlin'
  ))) s
);
update tnc_private.month_archives a
set payload = jsonb_set(payload,'{readings}',(
  select coalesce(jsonb_agg(p order by n),'[]')
  from jsonb_array_elements(a.payload->'readings') with ordinality as x(p,n)
  where (p->>'recorded_at')::timestamptz >= a.period::timestamp at time zone 'Europe/Berlin'
))
where exists (select from jsonb_array_elements(a.payload->'readings') p
  where (p->>'recorded_at')::timestamptz < a.period::timestamp at time zone 'Europe/Berlin');

-- At most one rolling baseline per company, attached to its oldest month.
-- When that month expires this state is consumed and replaced atomically.
alter table tnc_private.month_archives add column opening jsonb;
create or replace function tnc_private.seal_months(p_company uuid, p_initial boolean default false)
returns void language plpgsql security definer set search_path = '' as $$
declare
  m date := tnc_private.berlin_month();
  first_month date;
  d date;
  next_d date;
  start_at timestamptz;
  end_at timestamptz;
  cfg jsonb;
  br jsonb;
  mat jsonb;
  points jsonb;
begin
  if exists (select from tnc_private.month_archives
             where company_id=p_company and period=(m-interval '1 month')::date)
    then return; end if;
  -- Cron, first read and first post-midnight setup change may race.
  perform pg_advisory_xact_lock(164203,hashtext(p_company::text));
  select max(period) + interval '1 month' into first_month
    from tnc_private.month_archives where company_id=p_company;
  if first_month is null then
    select date_trunc('month',least(c.created_at,(
      select min(r.recorded_at) from public.readings r
      join public.branches b on b.id=r.branch_id where b.company_id=c.id
    )) at time zone 'Europe/Berlin')::date into first_month
    from public.companies c where c.id=p_company;
  end if;
  if first_month is null or first_month >= m then return; end if;
  first_month := greatest(first_month,(m-interval '13 months')::date);
  select (to_jsonb(s) - 'branch_drafts') || jsonb_build_object('branch_drafts',
    jsonb_build_object('regions',coalesce(s.branch_drafts->'regions','[]'::jsonb)))
  into cfg from public.company_setup s where s.company_id=p_company;
  select coalesce(jsonb_agg(jsonb_build_object(
    'id',b.id,'company_id',b.company_id,'name',b.name,'city',b.city,
    'area_sqm',b.area_sqm,'capacity_counts',b.capacity_counts
  ) order by b.created_at,b.name,b.id),'[]'::jsonb) into br
    from public.branches b where b.company_id=p_company;
  select coalesce(jsonb_agg(jsonb_build_object(
    'id',a.id,'company_id',a.company_id,'name',a.name,'unit',a.unit,'active',a.active
  ) order by a.created_at,a.name,a.id),'[]'::jsonb) into mat
    from public.materials a where a.company_id=p_company;

  d := first_month;
  while d < m loop
    next_d := (d+interval '1 month')::date;
    start_at := d::timestamp at time zone 'Europe/Berlin';
    end_at := next_d::timestamp at time zone 'Europe/Berlin';
    select coalesce(jsonb_agg(jsonb_build_object(
        'id',r.id,'branch_id',r.branch_id,'material_id',r.material_id,
        'reading_type',r.reading_type,'recorded_at',r.recorded_at,
        'value',r.value,'unit',r.unit
      ) order by r.recorded_at,r.id),'[]'::jsonb) into points
    from public.readings r join public.branches b on b.id=r.branch_id
    where b.company_id=p_company and r.recorded_at>=start_at and r.recorded_at<end_at;
    insert into tnc_private.month_archives(company_id,period,payload)
    values (p_company,d,jsonb_build_object(
      'version',1,'company_id',p_company,'month',to_char(d,'YYYY-MM'),
      'legacy',false,'setup',cfg,'branches',br,'materials',mat,'readings',points))
    on conflict(company_id,period) do nothing;
    d := next_d;
  end loop;
end
$$;

-- An isolated count after a shared closing is not the common opening.
-- Keep only possible alternative opening balances and validation witnesses
-- at this ONE edge. No IDs, photos, notes or complete old reports.
-- sharedBoundary resolves later days first. A pair still unresolved cannot
-- have met on a later day on which all eligible observations fit one hour.
create or replace function tnc_private.opening_checks(points jsonb)
returns jsonb language sql set search_path = '' as $$
  with observations as (
    select p, p->>'branch_id' b, coalesce(p->>'material_id',p->>'reading_type') k,
      date_trunc('milliseconds',(p->>'recorded_at')::timestamptz) t,
      ((p->>'recorded_at')::timestamptz at time zone 'Europe/Berlin')::date d
    from jsonb_array_elements(points) p
  ), series as (
    select *, max(t) over w final_at, min(d) over w first_day, max(d) over w last_day,
      lag(p) over seq prior, lead(p) over seq following,
      max(t) over (partition by b,k order by t groups between 1 following and 1 following) next_t,
      count(*) over (partition by b,k order by t groups between 1 preceding and 1 preceding) prior_count
    from observations
    window w as (partition by b,k), seq as (partition by b,k order by t,p->>'id')
  ), eligible as (
    select *, max(t) over w - min(t) over w <= interval '1 hour' as aligned
    from series where d<>first_day or d=last_day
    window w as (partition by k,d)
  ), pairs as (
    select x.k,x.b,x.t,x.d,
      max(x.d) filter (where x.aligned) over (partition by x.k,x.b,y.b) as newest
    from eligible x join eligible y
    on x.k=y.k and x.d=y.d and x.b<>y.b and y.t between x.t-interval '1 hour' and x.t+interval '1 hour'
  ), possible as (
    select distinct k,b,t from pairs where newest is null or d>=newest
  ), needed as (
    select s.*, c.t is not null candidate,
      min(c.t) over (partition by s.b,s.k) as first_possible
    from series s left join possible c using(k,b,t)
  )
  select coalesce(jsonb_agg((p-'id') || jsonb_build_object('openingCandidate',candidate)
    order by t,p->>'id'),'[]') from needed n
  where
    -- Last balances are already in the seed except for invalid or conflicting batches.
    (t=final_at and ((p->>'value')::numeric<0 or
      (p->>'reading_type'='strom' and p->>'unit'<>'kWh') or
      (p->>'reading_type'='wasser' and p->>'unit'<>'m³') or
      exists (select from series z where z.b=n.b and z.k=n.k and z.t=n.t
        and (z.p->'value',z.p->'unit') is distinct from (n.p->'value',n.p->'unit'))))
    or (t<final_at and (candidate or
      -- A reversal, unit change or conflict can invalidate a proposed
      -- opening. Do not retain earlier routine intermediate observations.
      (t>=coalesce(first_possible,final_at) or next_t>=coalesce(first_possible,final_at))
      and (prior_count>1 or (prior->>'value')::numeric<0 or p->>'unit'<>following->>'unit' or p->>'unit'<>prior->>'unit'
        or t=date_trunc('milliseconds',(following->>'recorded_at')::timestamptz)
        or t=date_trunc('milliseconds',(prior->>'recorded_at')::timestamptz)
        or case when p->>'reading_type'='betriebsmittel'
           then (p->>'value')::numeric<(following->>'value')::numeric or (p->>'value')::numeric>(prior->>'value')::numeric
           else (p->>'value')::numeric>(following->>'value')::numeric or (p->>'value')::numeric<(prior->>'value')::numeric end)))
$$;

revoke all on function tnc_private.opening_checks(jsonb) from public, anon, authenticated, service_role;
-- Both the scheduler and the first report after midnight may arrive first.
create function tnc_private.roll_archive(co uuid, m date) returns void
language plpgsql security definer set search_path = '' as $$
declare
  cutoff date := (m-interval '13 months')::date;
  expired record;
  points jsonb;
  next_period date;
  info jsonb;
begin
  if not exists (select from tnc_private.month_archives where company_id=co and period<cutoff)
    then return; end if;
  perform pg_advisory_xact_lock(164203,hashtext(co::text));
  for expired in select period,payload from tnc_private.month_archives
    where company_id=co and period<cutoff order by period
  loop
    next_period := (expired.period+interval '1 month')::date;
    select coalesce(jsonb_agg(p order by n),'[]') into points
      from jsonb_array_elements(expired.payload->'readings') with ordinality as x(p,n)
      where (p->>'recorded_at')::timestamptz < next_period::timestamp at time zone 'Europe/Berlin';
    select opening into info from tnc_private.month_archives
      where company_id=co and period=expired.period;
    update tnc_private.month_archives set opening=jsonb_build_object(
      'seed',(select coalesce(jsonb_agg(case when s ? 'stockRates' then
        jsonb_set(s,'{stockRates}',(select coalesce(jsonb_agg(r order by idx),'[]')
          from jsonb_array_elements(s->'stockRates') with ordinality as x(r,idx)
          where (r->>'endDay')::date >= next_period-90)) else s end),'[]')
        from jsonb_array_elements(tnc_private.advance_rates(coalesce(info->'seed','[]'),points)) s),
      'checks',tnc_private.opening_checks(points),
      'regional',coalesce((
        select jsonb_agg(jsonb_build_object('id',b->'id','area_sqm',b->'area_sqm','capacity_counts',b->'capacity_counts'))
          from jsonb_array_elements(expired.payload->'branches') b
          where exists (select from jsonb_array_elements(expired.payload#>'{setup,branch_drafts,regions}') r
            where r->'branchIds' ? (b->>'id'))),'[]'),
      'industry',expired.payload#>>'{setup,industry}'
    ) where company_id=co and period=next_period;
    delete from tnc_private.month_archives where company_id=co and period=expired.period;
  end loop;
end
$$;
revoke all on function tnc_private.roll_archive(uuid,date) from public, anon, authenticated, service_role;

create or replace function tnc_private.close_and_expire_months() returns void
language plpgsql security definer set search_path = '' as $$
declare
  c uuid;
begin
  for c in select id from public.companies order by id loop
    perform tnc_private.seal_months(c);
    perform tnc_private.roll_archive(c,tnc_private.berlin_month());
  end loop;
end
$$;

create or replace function tnc_private.month_archive(p_company_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  m date := tnc_private.berlin_month();
  result jsonb;
  edge jsonb;
begin
  if auth.uid() is null or not coalesce((
    tnc_rls.is_company_leader(p_company_id) or public.tnc_is_platform_admin()
  ),false) then raise exception 'Kein Zugriff' using errcode='42501'; end if;
  perform tnc_private.seal_months(p_company_id);
  perform tnc_private.roll_archive(p_company_id,m);
  select opening into edge from tnc_private.month_archives
    where company_id=p_company_id and period=m-interval '13 months';
  select jsonb_build_object('current',to_char(m,'YYYY-MM'),'compact',true,
    'bridgeFrom',(select to_char(bridge_from,'YYYY-MM') from tnc_private.month_cutover),
    'months',coalesce(jsonb_agg(payload || jsonb_build_object('version',2)
      || case when initial_rates is null then '{}'::jsonb
              else jsonb_build_object('initialRates',initial_rates) end order by period),'[]'::jsonb))
  into result from tnc_private.month_archives
  where company_id=p_company_id and period >= m-interval '13 months' and period < m;
  return result || coalesce(edge,'{}'::jsonb);
end
$$;
