-- Direct hourly rates use hourly and leave pay NULL. Gross inputs also produce an hourly rate.
-- Keep earlier staff data readable on installations that still have fixed fees.
alter table tnc_private.job_staff
  add constraint job_staff_hourly_cost_only
  check (pay is null or (pay->>'mode') is not distinct from 'gross') not valid;

do $$
begin
  if not exists (
    select 1 from tnc_private.job_staff
    where pay is not null and (pay->>'mode') is distinct from 'gross'
  ) then
    alter table tnc_private.job_staff validate constraint job_staff_hourly_cost_only;
  end if;
end;
$$;
