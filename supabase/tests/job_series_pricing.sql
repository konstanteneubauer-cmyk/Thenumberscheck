-- Fixed dates make this independent of today's open accounting month.
begin;
do $$
declare
  cid uuid := gen_random_uuid(); monthly uuid := gen_random_uuid(); once_id uuid := gen_random_uuid();
  visits jsonb; total numeric;
begin
  insert into public.companies(id,name) values(cid,'Test Einsatzserie');
  insert into tnc_private.job_series(company_id,id,starts_on,ends_on,week_mask,site,task,plan,holiday_region,revenue_mode,once_due)
    values(cid,monthly,'2027-01-02','2027-03-31',127,'Praxis','Reinigung','{"revenue":1000}','ST','monthly',null),
          (cid,once_id,'2027-01-06',null,127,'Büro','Reinigung','{"revenue":1000}',null,'once','2027-01-06');
  visits := tnc_private.scheduled_jobs(cid,date '2027-01-01');
  assert not exists(select from jsonb_array_elements(visits) j where j#>>'{series,id}'=monthly::text and j->>'date'='2027-01-06');
  assert exists(select from jsonb_array_elements(visits) j where j#>>'{series,id}'=once_id::text and j->>'date'='2027-01-06' and j#>>'{plan,revenue}'='1000');
  select sum((j#>>'{plan,revenue}')::numeric) into total from
    generate_series(1,3) m cross join lateral jsonb_array_elements(tnc_private.scheduled_jobs(cid,make_date(2027,m,1))) j;
  assert total=4000;
  insert into tnc_private.jobs(company_id,id,series_id,service_day,site,task,plan,cancelled)
    values(cid,tnc_private.series_occurrence_id(monthly,'2027-01-02'),monthly,'2027-01-02','Praxis','Reinigung','{"revenue":1000}',true);
  visits := tnc_private.scheduled_jobs(cid,date '2027-01-01');
  assert exists(select from jsonb_array_elements(visits) j where j#>>'{series,id}'=monthly::text and j->>'date'='2027-01-03' and j#>>'{plan,revenue}'='1000');
  assert tnc_private.next_series_visit(cid,null,'2026-12-25',null,16,'ST')=date '2027-01-08';
  assert tnc_private.next_series_visit(cid,null,'2027-01-06',null,127,'BE')=date '2027-01-06';
end;
$$;
rollback;
