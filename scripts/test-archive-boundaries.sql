-- Run as database owner after the archive-boundaries migration.
-- Synthetic JSON only. No production table is written or read.
do $test$
declare
  samples jsonb;
  seed jsonb := '[]';
  checks jsonb;
  m integer;
begin
  -- Three weeks at 10 kWh/day, followed by a sustained doubling. New
  -- warnings must not train the normal range up, including across expiry.
  for m in 0..3 loop
    select coalesce(jsonb_agg(jsonb_build_object(
      'branch_id','a','reading_type','strom','unit','kWh',
      'value',70*least(i,3)+140*greatest(0,i-3),
      'recorded_at',(d+time '06:00') at time zone 'Europe/Berlin'
    ) order by d),'[]') into samples
    from (select i,date '2026-12-07'+7*i as d from generate_series(0,15) i) v
    where date_trunc('month',d)=date '2026-12-01'+m*interval '1 month';
    seed := tnc_private.advance_rates(seed,samples);
    if seed#>'{0,rates}' is distinct from '[10,10,10]'::jsonb then
      raise exception 'Changed normal range after % months', m+1;
    end if;
  end loop;
  if seed#>>'{0,last,value}' is distinct from '1890' then
    raise exception 'Incorrect opening meter balance';
  end if;

  -- Two branches close together on the 25th. A later reading by A must
  -- not remove that shared opening. Earlier common counts are redundant.
  select jsonb_agg(jsonb_build_object(
    'branch_id',b,'reading_type','strom','unit','kWh','value',d*10,
    'recorded_at',make_timestamptz(2027,1,d,6,0,0,'Europe/Berlin')
  )) into samples
  from (values ('a',1),('b',1),('a',12),('b',12),('a',25),('b',25),('a',31)) v(b,d);
  checks := tnc_private.opening_checks(samples);
  if jsonb_array_length(checks)<>1 or
     not (checks @> '[{"branch_id":"a","value":250,"openingCandidate":true}]') then
    raise exception 'Missing or redundant opening';
  end if;
end
$test$;

-- The same one-unit increase over seven days must survive a connection
-- that would otherwise round a double to fifteen significant digits.
do $test$
declare
  orig text := current_setting('extra_float_digits');
  result jsonb;
begin
  perform set_config('extra_float_digits','0',true);
  result := tnc_private.advance_rates('[]','[
    {"branch_id":"a","reading_type":"strom","unit":"kWh","recorded_at":"2027-01-01T10:00Z","value":2},
    {"branch_id":"a","reading_type":"strom","unit":"kWh","recorded_at":"2027-01-08T10:00Z","value":3}
  ]');
  if (result#>>'{0,rates,0}')::float8 is distinct from 1::float8/7 then
    raise exception 'Lost baseline precision';
  end if;
  perform set_config('extra_float_digits',orig,true);
end
$test$;
