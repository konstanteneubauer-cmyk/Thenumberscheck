-- Close at Berlin midnight even when no browser is open. Backfill once with
-- the currently displayed configuration and the original first-day boundary.
-- Never use a later tariff, unit, capacity, area, assignment or live checkpoint.
lock table public.companies, public.branches, public.company_setup, public.materials,
  public.readings, public.purchases, public.closure_periods, public.order_plans
  in share row exclusive mode;

create table tnc_private.month_archives (
  company_id uuid not null references public.companies(id) on delete cascade,
  period date not null check (extract(day from period) = 1),
  frozen_at timestamptz not null default clock_timestamp(),
  payload jsonb not null,
  primary key (company_id, period)
);
-- The current month at deployment was opened under the old boundary rule.
-- Its successor starts from the frozen last balance, even on a day-one reading.
create table tnc_private.month_cutover (
  singleton boolean primary key default true check(singleton),
  bridge_from date not null
);
alter table tnc_private.month_archives enable row level security;
alter table tnc_private.month_cutover enable row level security;
revoke all on tnc_private.month_archives, tnc_private.month_cutover
  from public, anon, authenticated, service_role;

create function tnc_private.berlin_month() returns date
language sql volatile set search_path = '' as $$
  select date_trunc('month', clock_timestamp() at time zone 'Europe/Berlin')::date
$$;
insert into tnc_private.month_cutover (bridge_from)
values ((tnc_private.berlin_month() + interval '1 month')::date);

-- The archived readings contain only the numeric inputs of the report.
-- Do not duplicate photos, notes, user identities, or editable form drafts.
create function tnc_private.seal_months(p_company uuid, p_initial boolean default false)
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
    -- Keep all previous-month checkpoints (shared dates can precede the
    -- last local reading), recent history for 90-day warnings and the last
    -- meter reference days across gaps. Only the one-off migration may take
    -- a next-month meter sample, copied once and never read live again.
    with candidates as (
      select r.id,r.branch_id,r.material_id,r.reading_type,r.recorded_at,r.value,r.unit,
        dense_rank() over(partition by r.branch_id,r.reading_type,r.material_id,
          (r.recorded_at < start_at)
          order by (r.recorded_at at time zone 'Europe/Berlin')::date desc) as day_rank
      from public.readings r join public.branches b on b.id=r.branch_id
      where b.company_id=p_company and (r.recorded_at < end_at
        or (p_initial and r.reading_type in ('strom','wasser')
          and r.recorded_at < ((next_d+1)::timestamp at time zone 'Europe/Berlin')))
    )
    select coalesce(jsonb_agg(to_jsonb(x)-'day_rank' order by x.recorded_at,x.id),'[]'::jsonb)
      into points from candidates x
      where x.recorded_at >= ((d-interval '1 month') at time zone 'Europe/Berlin')
        or (x.reading_type='betriebsmittel' and
            x.recorded_at >= ((d-interval '120 days') at time zone 'Europe/Berlin'))
        or (x.reading_type in ('strom','wasser') and x.day_rank <= 8);
    insert into tnc_private.month_archives(company_id,period,payload)
    values (p_company,d,jsonb_build_object(
      'version',1,'company_id',p_company,'month',to_char(d,'YYYY-MM'),
      'legacy',p_initial,'setup',cfg,'branches',br,'materials',mat,'readings',points))
    on conflict(company_id,period) do nothing;
    d := next_d;
  end loop;
end
$$;

-- An invoker endpoint delegates to one checked, non-exposed routine.
-- Standalone readers are never given the company-wide price history.
create function tnc_private.month_archive(p_company_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  m date := tnc_private.berlin_month();
  result jsonb;
begin
  if auth.uid() is null or not (
    tnc_rls.is_company_leader(p_company_id) or public.tnc_is_platform_admin()
  ) then raise exception 'Kein Zugriff' using errcode='42501'; end if;
  perform tnc_private.seal_months(p_company_id);
  select jsonb_build_object('current',to_char(m,'YYYY-MM'),
    'bridgeFrom',(select to_char(bridge_from,'YYYY-MM') from tnc_private.month_cutover),
    'months',coalesce(jsonb_agg(payload order by period),'[]'::jsonb))
  into result from tnc_private.month_archives
  where company_id=p_company_id and period >= m-interval '13 months' and period < m;
  return result;
end
$$;
create function public.tnc_month_archive(p_company_id uuid) returns jsonb
language sql security invoker set search_path = '' as $$
  select tnc_private.month_archive(p_company_id)
$$;

-- Capture the OLD configuration if the scheduler has not completed yet.
create function tnc_private.close_before_setup() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if tg_op <> 'INSERT' then perform tnc_private.seal_months(old.company_id); end if;
  if tg_op='INSERT' or (tg_op='UPDATE' and old.company_id is distinct from new.company_id)
    then perform tnc_private.seal_months(new.company_id); end if;
  if tg_op='DELETE' then return old; end if;
  return new;
end
$$;

-- Enforce both the original and the proposed date, even via old tabs,
-- direct writes and edits which move a record across a month boundary.
create function tnc_private.guard_closed_rows() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  m date := tnc_private.berlin_month();
  cutoff date := (m-interval '13 months')::date;
  prior date;
  proposed date;
begin
  if tg_table_name='readings' then
    if tg_op <> 'INSERT' then prior := (old.recorded_at at time zone 'Europe/Berlin')::date; end if;
    if tg_op <> 'DELETE' then proposed := (new.recorded_at at time zone 'Europe/Berlin')::date; end if;
  elsif tg_table_name='purchases' then
    if tg_op <> 'INSERT' then prior := old.purchased_on; end if;
    if tg_op <> 'DELETE' then proposed := new.purchased_on; end if;
  elsif tg_table_name='order_plans' then
    -- Open plans remain actionable even if the delivery window has passed.
    if tg_op <> 'INSERT' and old.status='erledigt' then prior := old.window_end; end if;
    if tg_op <> 'DELETE' and new.status='erledigt' and
       (tg_op='INSERT' or old.status='erledigt' or old.window_end is distinct from new.window_end)
       then proposed := new.window_end; end if;
  elsif tg_table_name='closure_periods' then
    if tg_op <> 'INSERT' then
      select (r.recorded_at at time zone 'Europe/Berlin')::date into strict prior
      from public.readings r where r.id=old.reopened_reading_id;
    end if;
    if tg_op <> 'DELETE' then
      select (r.recorded_at at time zone 'Europe/Berlin')::date into strict proposed
      from public.readings r where r.id=new.reopened_reading_id;
    end if;
  end if;
  -- Only the owner maintenance job may prune expired rows or strip their
  -- notes/photo references. No bypass for a month in the reporting window.
  if prior < cutoff and session_user='postgres' and auth.uid() is null then
    if tg_op='DELETE' then return old; end if;
    if tg_table_name='readings' and tg_op='UPDATE' and
       (to_jsonb(old)-'note'-'photo_path')=(to_jsonb(new)-'note'-'photo_path')
       and new.note is null and new.photo_path is null then return new; end if;
  end if;
  if prior < m or proposed < m or (tg_table_name<>'order_plans' and
       (prior >= m+interval '1 month' or proposed >= m+interval '1 month')) then
    raise exception 'Monat abgeschlossen. Nur der laufende Monat kann bearbeitet werden.';
  end if;
  if tg_op='DELETE' then return old; end if;
  return new;
end
$$;

-- A transaction begun in the previous month cannot commit pending data
-- after another transaction has already taken the next month's snapshot.
create function tnc_private.check_close_at_commit() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if date_trunc('month', transaction_timestamp() at time zone 'Europe/Berlin')::date
     <> tnc_private.berlin_month() then
    raise exception 'Monat abgeschlossen. Bitte Seite aktualisieren.';
  end if;
  return null;
end
$$;

create function tnc_private.close_and_expire_months() returns void
language plpgsql security definer set search_path = '' as $$
declare
  c uuid;
begin
  for c in select id from public.companies order by id loop
    perform tnc_private.seal_months(c);
  end loop;
  delete from tnc_private.month_archives
    where period < tnc_private.berlin_month() - interval '13 months';
end
$$;

revoke all on function tnc_private.berlin_month(), tnc_private.seal_months(uuid,boolean),
  tnc_private.close_before_setup(), tnc_private.guard_closed_rows(),
  tnc_private.check_close_at_commit(), tnc_private.close_and_expire_months(),
  tnc_private.month_archive(uuid), public.tnc_month_archive(uuid)
  from public, anon, authenticated, service_role;
grant execute on function tnc_private.month_archive(uuid), public.tnc_month_archive(uuid)
  to authenticated;

do $$
declare
  t text;
  c uuid;
begin
  foreach t in array array['company_setup','branches','materials','readings','purchases','closure_periods','order_plans'] loop
    execute format('create trigger tnc_00_close before insert or update or delete on public.%I for each row execute function tnc_private.%I()',
      t, case when t in ('company_setup','branches','materials') then 'close_before_setup' else 'guard_closed_rows' end);
    execute format('create constraint trigger tnc_99_check_close after insert or update or delete on public.%I deferrable initially deferred for each row execute function tnc_private.check_close_at_commit()',t);
  end loop;
  for c in select id from public.companies order by id loop
    perform tnc_private.seal_months(c,true);
  end loop;
end
$$;

-- Replace the existing named job in place. Freeze before pruning, in a
-- single transaction. 22 and 23 UTC cover summer and winter midnight.
SELECT cron.schedule('tnc-history-14-months', '0 22,23 * * *', $job$
DO $retention$
DECLARE
  cutoff_date constant date := (date_trunc('month', transaction_timestamp() AT TIME ZONE 'Europe/Berlin') - interval '13 months')::date;
  cutoff constant timestamptz := cutoff_date::timestamp AT TIME ZONE 'Europe/Berlin';
BEGIN
  PERFORM set_config('lock_timeout', '5s', true);

  -- One atomic sweep. Exclude concurrent edits while choosing the opening balances.
  LOCK TABLE public.readings, public.closure_periods IN SHARE ROW EXCLUSIVE MODE;

  PERFORM tnc_private.close_and_expire_months();

  DELETE FROM public.closure_periods c
  USING public.readings a, public.readings b
  WHERE c.closed_reading_id = a.id AND c.reopened_reading_id = b.id
    AND a.recorded_at < cutoff AND b.recorded_at < cutoff;

  -- Retain the latest pre-cutoff sample per branch and meter or article.
  -- If two different values share its timestamp, keep the conflict visible to validation.
  WITH expired AS (
    SELECT r.id,
      max(r.recorded_at) OVER w AS latest, r.recorded_at,
      row_number() OVER (PARTITION BY r.branch_id, r.reading_type, r.material_id,
          r.recorded_at, r.value, r.unit ORDER BY r.created_at DESC NULLS LAST, r.id DESC) AS duplicate_no
    FROM public.readings r
    WHERE r.recorded_at < cutoff
    WINDOW w AS (PARTITION BY r.branch_id, r.reading_type, r.material_id)
  ), endpoints AS (
    SELECT closed_reading_id AS id FROM public.closure_periods
    UNION SELECT reopened_reading_id FROM public.closure_periods
  )
  DELETE FROM public.readings r USING expired e
   WHERE r.id = e.id AND (e.recorded_at < e.latest OR e.duplicate_no > 1)
     AND NOT EXISTS (SELECT 1 FROM endpoints p WHERE p.id = r.id);

  -- Carry only the measurements, not historical notes or photo links.
  UPDATE public.readings SET note = NULL, photo_path = NULL
   WHERE recorded_at < cutoff AND (note IS NOT NULL OR photo_path IS NOT NULL);

  DELETE FROM public.purchases WHERE purchased_on < cutoff_date;
  DELETE FROM public.order_plans WHERE status = 'erledigt' AND window_end < cutoff_date;
END
$retention$;
$job$);
