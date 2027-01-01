-- End-to-end create, retrieve and revise an isolated order; all test data is rolled back.
begin;
do $$
declare
  cid uuid:=gen_random_uuid(); uid uuid:=gen_random_uuid(); worker uuid:=gen_random_uuid();
  root uuid:=gen_random_uuid(); successor uuid:=gen_random_uuid();
  jan date:=make_date(extract(year from (now() at time zone 'Europe/Berlin'))::int+1,1,1);
  feb date:=(jan+interval '1 month')::date;
  job jsonb; rule jsonb; result jsonb; report jsonb; draft jsonb; bad jsonb; rejected boolean;
  days date[]; total numeric;
begin
  foreach bad in array array['[]'::jsonb,'[1,32]','[10.5]','[0,15]','[null]'] loop
    rejected:=false;
    begin perform tnc_private.read_month_days(jsonb_build_object('monthDays',bad));
    exception when raise_exception then rejected:=true; end;
    assert rejected,'Invalid monthly dates';
  end loop;
  assert tnc_private.read_month_days('{"monthDay":20}')=array[20];
  assert tnc_private.read_month_days('{"monthDay":0}')=array[0];
  assert tnc_private.read_month_days('{"weekMask":3}') is null;
  insert into auth.users(id,email) values(uid,uid::text||'@example.invalid');
  insert into public.companies(id,name) values(cid,'Test mehrere Monatstage');
  insert into public.company_members(company_id,user_id,role) values(cid,uid,'leitung');
  perform set_config('request.jwt.claim.sub',uid::text,true);
  insert into tnc_private.job_staff(company_id,id,full_name,hourly) values(cid,worker,'Agnes',22.50);
  job:=jsonb_build_object('id',root,'date',jan+9,'version',0,'site','Großraumbüro West','task','Reinigung',
    'plan',jsonb_build_object('revenue',600,'expenses','[]'::jsonb,'labor',
    jsonb_build_array(jsonb_build_object('employeeId',worker,'name','Agnes','hours',8,'rate',22.50))));
  rule:=jsonb_build_object('start',jan,'end',null,'monthDays','[30,10,1,15,10]'::jsonb,'weekMask',127,
                          'revenueMode','monthly','skipHolidays',true,'region','ST');
  result:=public.tnc_jobs_workspace(cid,jsonb_build_object('kind','series','job',job,'rule',rule),null);
  assert result#>'{orderSchedules,0,monthDays}'='[1,10,15,30]'::jsonb;
  select array_agg((j->>'date')::date order by j->>'date'),sum((j#>>'{plan,revenue}')::numeric) into days,total
    from jsonb_array_elements(result->'jobs') j;
  assert days=array[jan+9,jan+14,jan+29] and total=600,'January holiday and single monthly fee';
  -- A retry with the same set in a different order must be idempotent.
  perform public.tnc_jobs_workspace(cid,jsonb_build_object('kind','series','job',job,'rule',rule||'{"monthDays":[1,10,15,30]}'),null);
  result:=public.tnc_jobs_workspace(cid,null,to_char(feb,'YYYY-MM'));
  select array_agg((j->>'date')::date order by j->>'date'),sum((j#>>'{plan,revenue}')::numeric) into days,total
    from jsonb_array_elements(result->'jobs') j;
  assert days=array[feb,feb+9,feb+14] and total=600,'February omits the 30th';
  assert (select sum((j#>>'{plan,labor,0,hours}')::numeric) from jsonb_array_elements(result->'jobs') j)=24;
  -- The 15th is an additional day of the saved series and of this draft.
  draft:=jsonb_build_object('start',jan,'end',null,'weekMask',127,'monthDays','[3,15]'::jsonb,
    'labor',jsonb_build_array(jsonb_build_object('employeeId',worker,'hours',3)));
  report:=public.tnc_job_hours_preview(cid,draft);
  assert (report#>>'{0,date}')::date=jan+14 and (report#>>'{0,total}')::numeric=11;
  assert public.tnc_job_hours_preview(cid,draft||'{"monthDays":[3,14]}')='[]';
  assert public.tnc_job_hours_preview(cid,jsonb_set(draft,'{labor,0,hours}','2'))='[]';
  -- Keep the first two appointments, then change the remaining days of the same order.
  result:=public.tnc_jobs_workspace(cid,jsonb_build_object('kind','reviseOrder','id',root,'version',1,'from',jan+15,
    'job',job||jsonb_build_object('id',successor,'date',jan+19),
    'rule',rule||jsonb_build_object('start',jan+15,'monthDays','[20,25]'::jsonb)),to_char(jan,'YYYY-MM'));
  select array_agg((j->>'date')::date order by j->>'date'),sum((j#>>'{plan,revenue}')::numeric) into days,total
    from jsonb_array_elements(result->'jobs') j;
  assert days=array[jan+9,jan+14,jan+19,jan+24] and total=600,'revision cannot bill again';
  assert tnc_private.next_series_visit(cid,successor,jan+20,null,127,'ST')=jan+24,'next additional day';
end;
$$;
rollback;
