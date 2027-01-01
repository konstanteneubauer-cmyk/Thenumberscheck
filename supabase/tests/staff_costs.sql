-- No company records are needed to verify the three personal cost methods.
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
