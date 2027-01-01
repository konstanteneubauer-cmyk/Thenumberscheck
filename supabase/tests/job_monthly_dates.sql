-- Exercise the same RPCs used by the editor, with an isolated and rolled-back order.
begin;
do $$
declare
  cid uuid:=gen_random_uuid(); uid uuid:=gen_random_uuid(); person uuid:=gen_random_uuid();
  root uuid:=gen_random_uuid(); successor uuid:=gen_random_uuid();
  jan date:=make_date(extract(year from (now() at time zone 'Europe/Berlin'))::int+1,1,1);
  feb date:=(jan+interval '1 month')::date; feb_last date:=(jan+interval '2 months')::date-1;
  job jsonb; rule jsonb; result jsonb; draft jsonb; rejected boolean:=false;
begin
  assert tnc_private.next_series_visit(cid,null,date '2027-01-21',null,127,null,20)=date '2027-02-20';
  assert tnc_private.next_series_visit(cid,null,date '2027-05-01',null,127,'ST',1)=date '2027-06-01';
  assert tnc_private.next_series_visit(cid,null,date '2027-05-01',null,127,null,1)=date '2027-05-01';
  assert tnc_private.next_series_visit(cid,null,date '2028-02-01',date '2028-02-29',127,null,31) is null;
  assert tnc_private.next_series_visit(cid,null,date '2028-02-01',null,127,null,0)=date '2028-02-29';
  assert tnc_private.next_series_visit(cid,null,date '2027-02-01',null,127,null,0)=date '2027-02-28';

  insert into auth.users(id,email) values(uid,uid::text||'@example.invalid');
  insert into public.companies(id,name) values(cid,'Test monatliche Einsätze');
  insert into public.company_members(company_id,user_id,role) values(cid,uid,'leitung');
  perform set_config('request.jwt.claim.sub',uid::text,true);
  insert into tnc_private.job_staff(company_id,id,full_name,hourly) values(cid,person,'Agnes',21.67);
  job:=jsonb_build_object('id',root,'date',jan+19,'version',0,'site','Arztpraxis','task','Reinigung',
    'plan',jsonb_build_object('revenue',1000,'expenses','[]'::jsonb,'labor',
    jsonb_build_array(jsonb_build_object('employeeId',person,'name','Agnes','hours',2,'rate',21.67))));
  rule:=jsonb_build_object('start',jan,'end',null,'monthDay',20,'weekMask',127,'revenueMode','monthly','skipHolidays',false);
  begin
    perform public.tnc_jobs_workspace(cid,jsonb_build_object('kind','series','job',job,'rule',rule||'{"monthDay":20.5}'),null);
  exception when raise_exception then rejected:=true; end;
  assert rejected,'reject fractional days';

  result:=public.tnc_jobs_workspace(cid,jsonb_build_object('kind','series','job',job,'rule',rule),null);
  assert jsonb_array_length(result->'jobs')=1 and (result#>>'{jobs,0,date}')::date=jan+19;
  assert result#>>'{jobs,0,series,monthDay}'='20' and result#>>'{orderSchedules,0,monthDay}'='20';
  result:=public.tnc_jobs_workspace(cid,null,to_char(feb,'YYYY-MM'));
  assert jsonb_array_length(result->'jobs')=1 and (result#>>'{jobs,0,date}')::date=feb+19;
  assert (result#>>'{jobs,0,plan,revenue}')::numeric=1000;

  draft:=jsonb_build_object('start',jan,'end',null,'weekMask',127,'monthDay',20,'labor',
    jsonb_build_array(jsonb_build_object('employeeId',person,'hours',9)));
  assert (public.tnc_job_hours_preview(cid,draft)#>>'{0,date}')::date=jan+19;
  assert (public.tnc_job_hours_preview(cid,draft-'monthDay')#>>'{0,date}')::date=jan+19;
  assert public.tnc_job_hours_preview(cid,draft||'{"monthDay":21}')='[]';
  assert public.tnc_job_hours_preview(cid,jsonb_set(draft,'{labor,0,hours}','8'))='[]';
  result:=public.tnc_jobs_workspace(cid,jsonb_build_object('kind','reviseOrder','id',root,'version',1,'from',jan+20,
    'job',job||jsonb_build_object('id',successor,'date',jan+30),
    'rule',rule||jsonb_build_object('start',jan+20,'monthDay',0)),to_char(jan,'YYYY-MM'));
  assert jsonb_array_length(result->'jobs')=2;
  assert (result#>>'{jobs,0,date}')::date=jan+19 and (result#>>'{jobs,1,date}')::date=jan+30;
  assert (select sum((j#>>'{plan,revenue}')::numeric) from jsonb_array_elements(result->'jobs') j)=1000;
  result:=public.tnc_jobs_workspace(cid,null,to_char(feb,'YYYY-MM'));
  assert jsonb_array_length(result->'jobs')=1 and (result#>>'{jobs,0,date}')::date=feb_last;
  assert result#>>'{jobs,0,series,monthDay}'='0';
  assert (public.tnc_job_hours_preview(cid,draft||'{"monthDay":31}')#>>'{0,date}')::date=jan+30;
  assert public.tnc_job_hours_preview(cid,draft||jsonb_build_object('monthDay',31,'start',feb,'end',feb_last))='[]';
end;
$$;
rollback;
