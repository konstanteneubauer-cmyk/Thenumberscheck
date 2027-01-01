-- Pure regression checks. Can run in any migrated database without accessing company records.
do $$
declare
  st jsonb := tnc_private.payroll_days(2027,'ST');
  bw jsonb := tnc_private.payroll_days(2027,'BW');
  cal jsonb := jsonb_build_object('year',2027,'paid',st->'paid','national',st->'days',
    'sites',jsonb_build_array(jsonb_build_object('name','Praxis','city','Thale','days',st->'days'),
     jsonb_build_object('name','Praxis','city','Stuttgart','days',bw->'days')));
  c jsonb := '{"mode":"gross","monthly":3000,"weekly":40,"surcharge":25,"weekMask":31,"vacation":30}';
begin
  assert tnc_private.payroll_easter(2027)=date '2027-03-28';
  assert tnc_private.payroll_hourly(c,cal,'Praxis · Thale')=25.00;
  assert tnc_private.payroll_hourly(c,cal,'Praxis · Stuttgart')=25.22;
  assert tnc_private.payroll_hourly(c,cal,'anderer Ort')=25.11;
  assert tnc_private.payroll_hourly(c,cal,'Praxis')=25.11;
  assert tnc_private.payroll_hourly(c-'monthly'||'{"hourlyGross":15}',cal,'Praxis · Thale')=21.75;
  assert tnc_private.payroll_days(2028,'ST')->'days' <> st->'days';
  assert tnc_private.payroll_config('{"mode":"gross","daysPerWeek":5,"sick":20,"holidays":10}')='{"mode":"gross","weekMask":31}';
  assert tnc_private.payroll_hourly('{"mode":"manual","manual":35.50}',cal)=35.50;
end;
$$;
