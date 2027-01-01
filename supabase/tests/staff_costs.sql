-- Check hourly calculations and compatibility with historical fixed-fee records.
do $$
declare
  st jsonb := tnc_private.payroll_days(2027,'ST');
  cal jsonb := jsonb_build_object('year',2027,'paid',st->'paid','national',st->'days','sites','[]'::jsonb);
  gross jsonb := '{"mode":"gross","monthly":3000,"weekly":40,"surcharge":25,"weekMask":31,"vacation":30}';
begin
  assert tnc_private.staff_cost(null,null,cal,null) is null;
  assert tnc_private.staff_cost(null,24,cal,null)=24;
  assert tnc_private.staff_cost('{"mode":"flat","amount":60}',null,cal,null)=60;
  assert tnc_private.staff_cost(gross,null,cal,null)=25;
  assert tnc_private.staff_cost_preview(gross || '{"vacation":365}',null,cal) is null;
end;
$$;

-- Exercise the installed staff constraint on synthetic pay inputs only.
do $$
declare
  rule text := pg_get_constraintdef((
    select oid from pg_constraint where conrelid='tnc_private.job_staff'::regclass
      and conname='job_staff_hourly_cost_only'
  ));
begin
  create temporary table staff_cost_test (pay jsonb) on commit drop;
  execute 'alter table pg_temp.staff_cost_test add constraint hourly_cost_test ' || rule;
  insert into pg_temp.staff_cost_test values (null), ('{"mode":"gross","monthly":3000}');
  begin
    insert into pg_temp.staff_cost_test values ('{"mode":"flat","amount":60}');
    raise exception 'A new fixed fee must not be accepted';
  exception when check_violation then null;
  end;
end;
$$;
