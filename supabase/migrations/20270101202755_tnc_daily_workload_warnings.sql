-- Advisory only. Both previews and saved plans use the same cross-site workload.
create function tnc_private.work_hour_warnings(cid uuid, draft jsonb)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare
  starts date; until_day date; mask int; region text; omit_job uuid; omit_series uuid;
  person jsonb; worker uuid; caption text; proposed numeric; other numeric; possible numeric;
  span record; d date; remaining int; bit_day int; found_day boolean;
  warnings jsonb := '[]';
begin
  if auth.uid() is null or public.tnc_admin_role() is not null or not exists (
    select from public.company_members cm where cm.company_id=cid and cm.user_id=auth.uid() and cm.role='leitung'
  ) then raise exception 'Keine Berechtigung.' using errcode='42501'; end if;
  if octet_length(draft::text)>524288 or jsonb_typeof(draft->'labor') is distinct from 'array'
    or jsonb_array_length(draft->'labor')>100 then raise exception 'Ungültige Arbeitszeitangaben.'; end if;
  starts := (draft->>'start')::date;
  until_day := coalesce((draft->>'end')::date,date '9999-12-31');
  mask := tnc_private.job_number(draft->'weekMask',1,127,0)::int;
  region := draft->>'region'; omit_job := (draft->>'excludeJob')::uuid; omit_series := (draft->>'excludeSeries')::uuid;
  if starts is null or starts<date '0001-01-01' or until_day<starts or until_day>date '9999-12-31'
    then raise exception 'Ungültiger Zeitraum.'; end if;
  for person in select value from jsonb_array_elements(draft->'labor') loop
    worker := (person->>'employeeId')::uuid;
    proposed := tnc_private.job_number(person->'hours',0.01,24);
    select full_name into caption from tnc_private.job_staff where company_id=cid and id=worker;
    if not found then continue; end if;
    found_day := false;
    -- Between boundaries the recurring weekly load is constant except for
    -- holidays, which can only remove hours. Isolate each stored exception day.
    for span in
      with templates as materialized (
        select s.id,s.starts_on,s.ends_on from tnc_private.job_series s
        where s.company_id=cid and s.id is distinct from omit_series and s.starts_on<=until_day
          and (s.ends_on is null or s.ends_on>=starts) and (s.week_mask & mask)<>0
          and s.plan->'labor' @> jsonb_build_array(jsonb_build_object('employeeId',worker))
      ), exceptions as (
        select j.service_day from tnc_private.jobs j where j.company_id=cid and j.service_day between starts and until_day
          and (j.series_id in (select id from templates) or
            (not j.cancelled and coalesce(j.actual,j.plan)->'labor' @> jsonb_build_array(jsonb_build_object('employeeId',worker))))
      ), boundaries(day) as (
        select starts union select starts_on from templates union select ends_on+1 from templates
        union select service_day from exceptions union select service_day+1 from exceptions
      )
      select day as lo,coalesce(lead(day) over(order by day)-1,until_day) as hi
      from boundaries where day between starts and until_day order by day
    loop
      d := span.lo; remaining := mask;
      while d<=span.hi and remaining<>0 loop
        bit_day := 1 << (extract(isodow from d)::int-1);
        if (remaining & bit_day)<>0 then
          with contributions as (
            select (l->>'hours')::numeric as hrs,true as scheduled
            from tnc_private.jobs j cross join lateral jsonb_array_elements(coalesce(j.actual,j.plan)->'labor') l
            where j.company_id=cid and j.service_day=d and not j.cancelled and j.id is distinct from omit_job
              and (omit_series is null or j.series_id is distinct from omit_series) and l->>'employeeId'=worker::text
            union all
            select (l->>'hours')::numeric, s.holiday_region is null or
              not(d=any(tnc_private.payroll_holidays(extract(year from d)::int,s.holiday_region)))
            from tnc_private.job_series s cross join lateral jsonb_array_elements(s.plan->'labor') l
            where s.company_id=cid and s.starts_on<=d and (s.ends_on is null or s.ends_on>=d)
              and (s.week_mask & bit_day)<>0 and s.id is distinct from omit_series and l->>'employeeId'=worker::text
              and (omit_job is null or tnc_private.series_occurrence_id(s.id,d)<>omit_job)
              and not exists(select from tnc_private.jobs j where j.company_id=cid and j.series_id=s.id and j.service_day=d)
          )
          select coalesce(sum(hrs),0),coalesce(sum(hrs) filter(where scheduled),0) into possible,other from contributions;
          if proposed+possible<=10 then
            remaining := remaining & ~bit_day;
          elsif proposed+other>10 and (region is null or not(d=any(tnc_private.payroll_holidays(extract(year from d)::int,region)))) then
            warnings := warnings || jsonb_build_object('employeeId',worker,'name',caption,'date',d,
              'hours',proposed,'otherHours',other,'total',proposed+other);
            found_day := true;
            exit;
          end if;
        end if;
        d := d+1;
      end loop;
      exit when found_day;
    end loop;
  end loop;
  return warnings;
end;
$$;

create function public.tnc_job_hours_preview(p_company_id uuid,p_draft jsonb)
returns jsonb language sql stable security invoker set search_path='' as $$
  select tnc_private.work_hour_warnings(p_company_id,p_draft);
$$;
revoke all on function tnc_private.work_hour_warnings(uuid,jsonb),public.tnc_job_hours_preview(uuid,jsonb)
  from public,anon,authenticated;
grant execute on function tnc_private.work_hour_warnings(uuid,jsonb),public.tnc_job_hours_preview(uuid,jsonb)
  to authenticated;

-- The existing workspace validates the write and serializes it per company.
-- Recheck the accepted hours under the same lock, even if a preview was stale.
create or replace function public.tnc_jobs_workspace(p_company_id uuid,p_action jsonb default null,p_month text default null)
returns jsonb language plpgsql security invoker set search_path='' as $$
declare
  result jsonb; saved jsonb; rule jsonb; request jsonb; reports jsonb;
  op text := p_action->>'kind';
begin
  result := tnc_private.jobs_workspace(p_company_id,p_action,p_month);
  if op in ('plan','actual','series') then
    select j into strict saved from jsonb_array_elements(result->'jobs') j
    where case when op='series' then j#>>'{series,id}'=p_action#>>'{job,id}' and j->>'date'=p_action#>>'{job,date}'
      else j->>'id'=p_action#>>'{job,id}' end;
    rule := saved->'series';
    request := case when op='series' then jsonb_build_object('start',saved->'date','end',rule->'end',
      'weekMask',rule->'weekMask','region',rule->'region','excludeSeries',rule->'id')
      else jsonb_build_object('start',saved->'date','end',saved->'date','weekMask',127,'excludeJob',saved->'id') end;
    request := request || jsonb_build_object('labor',case when op='actual' then saved#>'{actual,labor}' else saved#>'{plan,labor}' end);
    reports := tnc_private.work_hour_warnings(p_company_id,request);
    result := result || jsonb_build_object('workHourWarnings',reports);
  end if;
  return result;
end;
$$;
notify pgrst,'reload schema';
