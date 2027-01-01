-- Run only against an isolated, empty PostgreSQL test database with the
-- TNC tables and migrations loaded. Wrap in BEGIN / ROLLBACK.
-- Supply SET LOCAL tnc.test_database = 'empty-fixture' in that transaction.
do $test$
declare
  co uuid := gen_random_uuid();
  valid jsonb := '{"groups":{"strom":true},"items":[]}';
  t record;
  seen int := 0;
begin
  if current_setting('tnc.test_database',true) is distinct from 'empty-fixture'
     or exists (select from public.companies) then
    raise exception 'An empty test database is required';
  end if;
  insert into public.companies(id,name) values (co,'Prüfbetrieb');
  begin
    insert into public.company_setup(company_id,industry,planned_branch_count,setup_completed,metric_config)
      values (co,'Fitnessstudio',1,true,valid);
    raise exception 'Missing site accepted on insert';
  exception when check_violation then null; end;
  insert into public.company_setup(company_id,industry,planned_branch_count,setup_completed,metric_config)
    values(co,'Restaurant / Gastronomie',2,false,valid);
  insert into public.branches(company_id,name,city,area_sqm,capacity_counts)
    values(co,'West','Thale',23.5,'{"seats":0}');
  begin
    update public.company_setup set setup_completed=true where company_id=co;
    raise exception 'Missing second branch accepted';
  exception when check_violation then null; end;
  update public.company_setup set planned_branch_count=1 where company_id=co;
  for t in select * from (values
    ('Restaurant / Gastronomie','{"seats":0}','',true),
    ('Restaurant / Gastronomie','{"seats":-1}','',false),
    ('Restaurant / Gastronomie','{"seats":1.5}','',false),
    ('Restaurant / Gastronomie','{"seats":9007199254740992}','',false),
    ('Restaurant / Gastronomie','{"seats":12,"staff":"x"}','',false),
    ('Bäckerei / Café','{"seats":"10"}','',true),
    ('Fitnessstudio','{"members":500}','',true),
    ('Fitnessstudio','{"seats":20}','',false),
    ('Hotel / Pension','{"rooms":0}','',false),
    ('Hotel / Pension','{"rooms":1}','',true),
    ('Kindergarten / Kita','{"children":25}','',false),
    ('Kindergarten / Kita','{"children":25,"staff":3}','',true),
    ('Pflege / Altenheim','{"residents":0,"staff":0}','',true),
    ('Physiotherapie / Reha','{"places":1}','',true),
    ('Reinigung / Gebäudereinigung','{}','',true),
    ('Reinigung / Gebäudereinigung','{"cleaningObjects":12}','',true),
    ('Reinigung / Gebäudereinigung','{"cleaningObjects":-1}','',false),
    ('Sonstige Branche','{"other":8}','',false),
    ('Sonstige Branche','{"other":8}','Tische',true),
    ('Unbekannt','{}','',false)
  ) as cases(industry,counts,label,ok) loop
    update public.branches set capacity_counts=t.counts::jsonb where company_id=co;
    begin
      update public.company_setup set industry=t.industry, other_capacity_label=t.label,
        setup_completed=true where company_id=co;
      if not t.ok then raise exception 'Invalid branch accepted: %, %',t.industry,t.counts; end if;
      raise exception using errcode='Z0001'; -- restore draft for the next positive case
    exception
      when sqlstate 'Z0001' then null;
      when check_violation then if t.ok then raise; end if;
    end;
    seen := seen + 1;
  end loop;
  update public.branches set capacity_counts='{"seats":0}',city='  BERLIN  ' where company_id=co;
  for t in select * from (values
    (null::text,100,valid,false),('06502',100,valid,false),('10115',0,valid,false),
    ('10115',null,valid,false),('10115',100,null,false),
    ('10115',100,'{"groups":{"strom":false},"items":[]}'::jsonb,false),
    ('10115',100,'{"groups":{"betriebsmittel":true},"items":[{"group":"betriebsmittel","active":true,"unit":""}]}'::jsonb,false),
    ('10115',100,valid,true)
  ) as cases(postal,area,config,ok) loop
    update public.branches set area_sqm=t.area,postal_code=t.postal where company_id=co;
    begin
      update public.company_setup set metric_config=t.config,setup_completed=true where company_id=co;
      if not t.ok then raise exception 'Unexpected completion'; end if;
    exception when check_violation then if t.ok then raise; end if;
    end;
    seen := seen + 1;
  end loop;
  -- New plans for an already active company must not block saving.
  update public.company_setup set planned_branch_count=5, setup_completed=true where company_id=co;
  if not exists(select from public.company_setup where company_id=co and setup_completed and planned_branch_count=5)
     then raise exception 'Could not expand company'; end if;
  raise notice '% first-setup checks passed',seen+3;
end
$test$;

do $test$
declare
  samples jsonb;
  seed jsonb;
  prior jsonb;
begin
  select jsonb_agg(jsonb_build_object('branch_id','A','reading_type','betriebsmittel','material_id','soap',
    'recorded_at',(date '2027-01-01'+7*i+time '06:00') at time zone 'Europe/Berlin',
    'unit',case when i=3 then 'Flaschen' else 'Flasche' end,'value',100-7*i))
    into samples from generate_series(0,3) i;
  seed := tnc_private.advance_rates('[]',samples);
  if jsonb_array_length(seed#>'{0,stockRates}') is distinct from 3 then
    raise exception 'Lost normal usage after spelling change';
  end if;
  seed := tnc_private.advance_rates(seed,
    '[{"branch_id":"A","reading_type":"betriebsmittel","material_id":"soap","unit":"Kiste","value":70,"recorded_at":"2027-01-30T06:00:00Z"}]');
  if seed#>'{0,stockRates}' is distinct from '[]'::jsonb then raise exception 'Mixed different units'; end if;

  samples := '[
    {"branch_id":"A","reading_type":"strom","unit":"kWh","value":100,"recorded_at":"2027-01-31T06:00:00.123451Z"},
    {"branch_id":"A","reading_type":"strom","unit":"kWh","value":120,"recorded_at":"2027-01-31T06:00:00.123452Z"}
  ]';
  seed := tnc_private.advance_rates('[]',samples);
  if seed#>>'{0,last,value}' is distinct from '120' then raise exception 'Microseconds conflated'; end if;
  prior := jsonb_build_object('seed',seed);
  if tnc_private.opening_predecessors(prior,'[]')<>'[]'::jsonb then raise exception 'Excess opening'; end if;
  if jsonb_array_length(tnc_private.opening_predecessors(prior,
    '[{"branch_id":"A","reading_type":"strom","unit":"kWh","value":80,"recorded_at":"2027-02-28T06:00Z"}]'))<>1
    then raise exception 'Meter reversal lost'; end if;
  samples := jsonb_set(samples,'{0,recorded_at}',samples#>'{1,recorded_at}');
  prior := jsonb_build_object('seed',tnc_private.advance_rates('[]',samples),
    'checks',tnc_private.opening_checks(samples));
  if jsonb_array_length(tnc_private.opening_predecessors(prior,'[]'))<>2
    then raise exception 'Conflict lost after empty month'; end if;
end
$test$;
