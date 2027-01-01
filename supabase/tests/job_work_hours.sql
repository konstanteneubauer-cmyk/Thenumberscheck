-- This fixture runs in a rollback transaction. No existing tenant or login is used.
begin;
do $$
declare
  cid uuid := gen_random_uuid(); uid uuid := gen_random_uuid(); worker uuid := gen_random_uuid();
  other_worker uuid := gen_random_uuid(); stored uuid := gen_random_uuid(); series uuid := gen_random_uuid();
  blocked boolean := false; estimate jsonb; draft jsonb; report jsonb; job jsonb; response jsonb;
  today date := (statement_timestamp() at time zone 'Europe/Berlin')::date;
begin
  insert into auth.users(id,email) values(uid,uid::text||'@example.invalid');
  insert into public.companies(id,name) values(cid,'Test Tagesarbeitszeit');
  insert into public.company_members(company_id,user_id,role) values(cid,uid,'leitung');
  perform set_config('request.jwt.claim.sub',uid::text,true);
  insert into tnc_private.job_staff(company_id,id,full_name,hourly) values
    (cid,worker,'Agnes',25),(cid,other_worker,'Lea',30);
  estimate := jsonb_build_object('revenue',100,'expenses','[]'::jsonb,'labor',
    jsonb_build_array(jsonb_build_object('employeeId',worker,'hours',8,'rate',25,'name','Agnes')));
  draft := jsonb_build_object('start','2027-01-04','end','2027-01-04','weekMask',127,
    'labor',jsonb_set(estimate->'labor','{0,hours}','2'));
  insert into tnc_private.jobs(company_id,id,service_day,site,task,plan)
    values(cid,stored,'2027-01-04','Büro','Reinigung',estimate);
  assert public.tnc_job_hours_preview(cid,draft)='[]'::jsonb, '8 + 2 = 10';
  draft := jsonb_set(draft,'{labor,0,hours}','2.01');
  report := public.tnc_job_hours_preview(cid,draft);
  assert (report#>>'{0,total}')::numeric=10.01 and report#>>'{0,date}'='2027-01-04';
  assert public.tnc_job_hours_preview(cid,draft||jsonb_build_object('excludeJob',stored))='[]'::jsonb;
  assert public.tnc_job_hours_preview(cid,jsonb_set(draft,'{labor,0,employeeId}',to_jsonb(other_worker)))='[]'::jsonb;
  update tnc_private.jobs set actual=jsonb_set(estimate,'{labor,0,hours}','6') where company_id=cid and id=stored;
  assert public.tnc_job_hours_preview(cid,draft)='[]'::jsonb, 'Ist supersedes plan';
  begin
    perform public.tnc_job_hours_preview(gen_random_uuid(),draft);
  exception when insufficient_privilege then blocked := true; end;
  assert blocked, 'cross-company permission';

  insert into tnc_private.job_series(company_id,id,starts_on,week_mask,site,task,plan,holiday_region)
    values(cid,series,'2027-01-06',4,'Praxis','Reinigung',estimate,'ST');
  draft := jsonb_set(draft,'{labor,0,hours}','3') ||
    '{"start":"2026-04-01","end":null,"weekMask":4}'::jsonb;
  report := public.tnc_job_hours_preview(cid,draft);
  assert report#>>'{0,date}'='2027-01-13' and (report#>>'{0,total}')::numeric=11, 'unbounded and regional holiday';
  insert into tnc_private.jobs(company_id,id,series_id,service_day,site,task,plan,cancelled)
    values(cid,tnc_private.series_occurrence_id(series,'2027-01-13'),series,'2027-01-13','Praxis','Reinigung',estimate,true);
  assert public.tnc_job_hours_preview(cid,draft)#>>'{0,date}'='2027-01-20', 'cancelled occurrence';
  assert public.tnc_job_hours_preview(cid,draft||'{"end":"2027-01-19"}')='[]'::jsonb;
  assert public.tnc_job_hours_preview(cid,draft||'{"weekMask":16}')='[]'::jsonb;
  update tnc_private.job_series set holiday_region=null where company_id=cid and id=series;
  assert public.tnc_job_hours_preview(cid,draft||'{"region":"ST"}')#>>'{0,date}'='2027-01-20', 'holiday at draft site';
  assert public.tnc_job_hours_preview(cid,draft||'{"region":"BE"}')#>>'{0,date}'='2027-01-06';
  assert public.tnc_job_hours_preview(cid,draft||jsonb_build_object('excludeSeries',series))='[]'::jsonb;

  -- Replanning an order preserves cancelled days, even if another site has eight hours then.
  insert into tnc_private.jobs(company_id,id,service_day,site,task,plan)
    values(cid,gen_random_uuid(),'2027-01-13','Lager','Reinigung',estimate);
  assert public.tnc_job_hours_preview(cid,draft||jsonb_build_object('excludeSeries',series,'start','2027-01-13','end','2027-01-13'))='[]'::jsonb;

  -- Save the real workspace operation in this transaction. A warning must never block the save.
  today := greatest(today,date '2030-01-01');
  insert into tnc_private.jobs(company_id,id,service_day,site,task,plan)
    values(cid,gen_random_uuid(),today,'Lager','Reinigung',estimate);
  job := jsonb_build_object('id',gen_random_uuid(),'version',0,'date',today,'site','Arztpraxis',
    'task','Reinigung','plan',jsonb_set(estimate,'{labor,0,hours}','3'));
  response := public.tnc_jobs_workspace(cid,jsonb_build_object('kind','plan','job',job),null);
  assert (response#>>'{workHourWarnings,0,total}')::numeric>=11;
  assert exists(select from tnc_private.jobs where company_id=cid and id=(job->>'id')::uuid);
  job := jsonb_set(job,'{id}',to_jsonb(gen_random_uuid()));
  response := public.tnc_jobs_workspace(cid,jsonb_build_object('kind','series','job',job,'rule',
    jsonb_build_object('start',today,'end',today+7,'weekMask',127,'skipHolidays',false,'revenueMode','monthly')),null);
  assert (response#>>'{workHourWarnings,0,total}')::numeric>=14;
  assert exists(select from tnc_private.job_series where company_id=cid and id=(job->>'id')::uuid);
end;
$$;
rollback;
