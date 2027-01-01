begin;
do $$
declare
  cid uuid:=gen_random_uuid(); uid uuid:=gen_random_uuid(); worker uuid:=gen_random_uuid(); other_id uuid:=gen_random_uuid();
  m date:=date_trunc('month',now() at time zone 'Europe/Berlin')::date;
  month text:=to_char(m,'YYYY-MM'); future text:=to_char(m+interval '1 month','YYYY-MM');
  plan jsonb; rule jsonb; result_jobs jsonb; request jsonb; result jsonb; version uuid; denied boolean:=false;
begin
  insert into auth.users(id,email) values(uid,uid::text||'@example.invalid');
  insert into public.companies(id,name) values(cid,'Test Auslastung'),(other_id,'Test anderer Betrieb');
  insert into public.company_members(company_id,user_id,role) values(cid,uid,'leitung');
  insert into tnc_private.job_staff(company_id,id,full_name,hourly) values(cid,worker,'Agnes',24);
  perform set_config('request.jwt.claim.sub',uid::text,true);
  request:=jsonb_build_object('employeeId',worker,'version',null,'hours',160,'fixedCost',3000);
  result:=public.tnc_staff_capacity(cid,month,request);
  assert result#>>'{values,0,employeeId}'=worker::text and (result#>>'{values,0,hours}')::numeric=160;
  version:=(result#>>'{values,0,version}')::uuid;
  assert public.tnc_staff_capacity(cid,future)#>>'{values,0,version}'=version::text;
  -- Actual scheduling API: ten recurring eight-hour visits in the future month give 50% of 160 h.
  plan:=jsonb_build_object('id',gen_random_uuid(),'version',0,'site','Praxis','task','Reinigung','date',future||'-01',
    'plan',jsonb_build_object('revenue',600,'expenses','[]'::jsonb,'labor',jsonb_build_array(
       jsonb_build_object('employeeId',worker,'name','Agnes','rate',24,'hours',8))));
  rule:=jsonb_build_object('start',future||'-01','end',future||'-10','weekMask',127,'revenueMode','monthly','skipHolidays',false);
  perform public.tnc_jobs_workspace(cid,jsonb_build_object('kind','series','job',plan,'rule',rule),future);
  result_jobs:=public.tnc_jobs_workspace(cid,null,future);
  assert (select sum((j#>>'{plan,labor,0,hours}')::numeric) from jsonb_array_elements(result_jobs->'jobs') j)=80;

  begin perform public.tnc_staff_capacity(cid,month,request);
  exception when raise_exception then denied:=true; end;
  assert denied,'stale contract update';
  request:=request||jsonb_build_object('version',version,'hours',0,'fixedCost',null);
  result:=public.tnc_staff_capacity(cid,future,request);
  assert (result#>>'{values,0,hours}')::numeric=0 and result#>>'{values,0,fixedCost}' is null;
  assert public.tnc_staff_capacity(cid,month)#>>'{values,0,version}'=version::text;
  denied:=false;
  begin perform public.tnc_staff_capacity(other_id,month); exception when insufficient_privilege then denied:=true; end;
  assert denied,'company boundary';
  denied:=false;
  begin perform public.tnc_staff_capacity(cid,to_char(m-interval '1 month','YYYY-MM'),request); exception when raise_exception then denied:=true; end;
  assert denied,'closed month';
  perform set_config('request.jwt.claim.sub','',true);
  denied:=false;
  begin perform public.tnc_staff_capacity(cid,month); exception when insufficient_privilege then denied:=true; end;
  assert denied,'unauthenticated';
end;
$$;
rollback;
