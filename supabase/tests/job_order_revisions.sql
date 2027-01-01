-- Full RPC round trip with fictitious data, rolled back at the end.
begin;
do $$
declare
  cid uuid:=gen_random_uuid(); uid uuid:=gen_random_uuid(); worker uuid:=gen_random_uuid();
  root uuid:=gen_random_uuid(); revised uuid:=gen_random_uuid(); once_id uuid:=gen_random_uuid();
  today date:=(statement_timestamp() at time zone 'Europe/Berlin')::date;
  jan date; cutoff date; term date; history date; request jsonb; job jsonb; rule jsonb;
  result jsonb; before_rows jsonb; before_history jsonb; costs numeric; amount numeric; n int; failed boolean;
begin
  select make_date(y,1,1) into jan from generate_series(extract(year from today)::int,extract(year from today)::int+15) y
    where make_date(y,1,1)>=today and extract(isodow from make_date(y,1,1))=5 order by y limit 1;
  cutoff:=jan+14; term:=(jan+interval '3 months')::date; history:=(date_trunc('month',today)-interval '1 month')::date;
  insert into auth.users(id,email) values(uid,uid::text||'@example.invalid');
  insert into public.companies(id,name) values(cid,'Test Auftragslaufzeit');
  insert into public.company_members(company_id,user_id,role) values(cid,uid,'leitung');
  perform set_config('request.jwt.claim.sub',uid::text,true);
  insert into tnc_private.job_staff(company_id,id,full_name,hourly) values(cid,worker,'Agnes',21.67);
  job:=jsonb_build_object('id',root,'date',jan+3,'site','Arztpraxis','task','Reinigung','version',0,
    'plan',jsonb_build_object('labor',jsonb_build_array(jsonb_build_object('employeeId',worker,'hours',2,'rate',21.67,'name','Agnes')),
      'revenue',1000,'expenses','[]'::jsonb));
  rule:=jsonb_build_object('start',jan+1,'end',null,'weekMask',7,'revenueMode','monthly','skipHolidays',true,'region','ST');
  result:=public.tnc_jobs_workspace(cid,jsonb_build_object('kind','series','job',job,'rule',rule),to_char(jan,'YYYY-MM'));
  select count(*),sum((j#>>'{plan,revenue}')::numeric),sum((j#>>'{plan,labor,0,hours}')::numeric*(j#>>'{plan,labor,0,rate}')::numeric)
    into n,amount,costs from jsonb_array_elements(result->'jobs') j;
  assert n=11 and amount=1000 and costs=476.74 and amount-costs=523.26,'January sample';
  -- Put this existing order into a closed historical month and verify its original visits exactly.
  update tnc_private.job_series set starts_on=history where company_id=cid and id=root;
  before_history:=tnc_private.scheduled_jobs(cid,history);
  select jsonb_agg(j-'series' order by j->>'date') into before_rows from jsonb_array_elements(result->'jobs') j where (j->>'date')::date<cutoff;
  -- Test an explicitly cancelled Wednesday within the revised schedule.
  insert into tnc_private.jobs(company_id,id,series_id,service_day,site,task,plan,cancelled)
    values(cid,tnc_private.series_occurrence_id(root,jan+19),root,jan+19,'Arztpraxis','Reinigung',job->'plan',true);
  request:=jsonb_build_object('kind','reviseOrder','id',root,'version',1,'from',cutoff,
    'job',job || jsonb_build_object('id',revised,'date',cutoff),
    'rule',rule || jsonb_build_object('start',cutoff,'weekMask',127));
  result:=public.tnc_jobs_workspace(cid,request,to_char(jan,'YYYY-MM'));
  assert result->>'changedOrderId'=root::text and jsonb_array_length(result->'orderSchedules')=2;
  assert (select jsonb_agg(j-'series' order by j->>'date') from jsonb_array_elements(result->'jobs') j where (j->>'date')::date<cutoff)=before_rows;
  assert not exists(select from jsonb_array_elements(result->'jobs') j where (j->>'date')::date=jan+19);
  assert exists(select from jsonb_array_elements(result->'jobs') j where (j->>'date')::date=cutoff+1 and j#>>'{series,weekMask}'='127');
  assert (select sum((j#>>'{plan,revenue}')::numeric) from jsonb_array_elements(result->'jobs') j)=1000,'do not rebill after splitting';
  assert (select count(distinct j#>>'{series,orderId}') from jsonb_array_elements(result->'jobs') j)=1;
  failed:=false;
  begin perform public.tnc_jobs_workspace(cid,request,to_char(jan,'YYYY-MM')); exception when raise_exception then failed:=true; end;
  assert failed, 'stale version';
  failed:=false;
  begin perform public.tnc_jobs_workspace(cid,jsonb_build_object('kind','stopOrder','id',root,'version',2,'from',today-1),null);
  exception when raise_exception then failed:=true; end;
  assert failed,'yesterday is locked even in the current month';
  perform public.tnc_jobs_workspace(cid,jsonb_build_object('kind','stopOrder','id',revised,'version',2,'from',term),to_char(jan,'YYYY-MM'));
  assert tnc_private.scheduled_jobs(cid,term)='[]'::jsonb,'April termination';
  assert (select sum((j#>>'{plan,revenue}')::numeric) from jsonb_array_elements(tnc_private.scheduled_jobs(cid,(term-interval '1 month')::date)) j)=1000;
  assert (select jsonb_agg(j-'series' order by j->>'date') from jsonb_array_elements(before_history) j)=
    (select jsonb_agg(j-'series' order by j->>'date') from jsonb_array_elements(tnc_private.scheduled_jobs(cid,history)) j);
  -- An already earned one-time contract fee cannot be charged again by a schedule change.
  job:=job||jsonb_build_object('id',once_id);
  perform public.tnc_jobs_workspace(cid,jsonb_build_object('kind','series','job',job,'rule',rule||'{"revenueMode":"once"}'),to_char(jan,'YYYY-MM'));
  request:=request||jsonb_build_object('id',once_id,'job',job||jsonb_build_object('id',gen_random_uuid(),'date',cutoff),
    'rule',rule||jsonb_build_object('start',cutoff,'weekMask',127,'revenueMode','once'));
  result:=public.tnc_jobs_workspace(cid,request,to_char(jan,'YYYY-MM'));
  assert (select sum((j#>>'{plan,revenue}')::numeric) from jsonb_array_elements(result->'jobs') j where j#>>'{series,orderId}'=once_id::text)=1000;
  assert (select sum((j#>>'{plan,revenue}')::numeric) from jsonb_array_elements(tnc_private.scheduled_jobs(cid,(jan+interval '1 month')::date)) j where j#>>'{series,orderId}'=once_id::text)=0;
end;
$$;
rollback;
