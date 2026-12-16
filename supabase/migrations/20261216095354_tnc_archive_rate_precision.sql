-- Persist the same round-trippable daily rates as JavaScript. Some pooled
-- connections use extra_float_digits=0, which loses significant digits in
-- float8-to-JSON conversion before the comparison threshold is evaluated.
set local lock_timeout = '5s';
lock table tnc_private.month_archives in share row exclusive mode;
do $$
declare
  a record;
  history jsonb;
  rates jsonb;
  digits integer;
  original text := current_setting('extra_float_digits');
begin
  for a in select company_id, period, initial_rates from tnc_private.month_archives
           where initial_rates is not null and initial_rates <> '[]'::jsonb
  loop
    -- Reconstruct the original lookback solely from the immutable closes.
    -- Do not use any legacy copies of the following month's first day.
    with prior as (
      select p, ((p->>'recorded_at')::timestamptz at time zone 'Europe/Berlin')::date as d
      from tnc_private.month_archives earlier, jsonb_array_elements(earlier.payload->'readings') p
      where earlier.company_id=a.company_id and earlier.period<a.period
        and (p->>'recorded_at')::timestamptz <
          (earlier.period+interval '1 month') at time zone 'Europe/Berlin'
    ), ranked as (
      select *,dense_rank() over(partition by p->>'branch_id',p->>'reading_type',p->>'material_id'
                                 order by d desc) as day_rank from prior
    )
    select coalesce(jsonb_agg(p order by (p->>'recorded_at')::timestamptz,p->>'id'),'[]')
    into history from ranked where d >= a.period-interval '1 month'
      or (p->>'reading_type'='betriebsmittel' and d>=a.period-120)
      or (p->>'reading_type' in ('strom','wasser') and day_rank<=8);

    -- Only restore precision when the old serialization is an exact match.
    foreach digits in array array[0,3] loop
      perform set_config('extra_float_digits',digits::text,true);
      select coalesce(jsonb_agg((s-'last')||jsonb_build_object('hasLast',s?'last')),'[]')
        into rates from jsonb_array_elements(tnc_private.advance_rates('[]',history)) s;
      exit when digits=0 and rates is distinct from a.initial_rates;
      if digits=3 and rates is distinct from a.initial_rates then
        update tnc_private.month_archives set initial_rates=rates
        where company_id=a.company_id and period=a.period;
      end if;
    end loop;
  end loop;
  perform set_config('extra_float_digits',original,true);
end
$$;
alter function tnc_private.advance_rates(jsonb,jsonb) set extra_float_digits = 3;
