-- A personal planning assumption takes effect for this and following months,
-- until a later entry replaces it. Null restores the payroll-derived value.
create table tnc_private.staff_capacity (
  company_id uuid not null,
  employee_id uuid not null,
  effective_month date not null check (extract(day from effective_month)=1),
  hours numeric(6,2) check (hours between 0 and 744),
  fixed_cost numeric(12,2) check (fixed_cost between 0 and 10000000),
  version uuid not null default gen_random_uuid(),
  primary key (company_id,employee_id,effective_month),
  foreign key (company_id,employee_id) references tnc_private.job_staff(company_id,id) on delete cascade
);
alter table tnc_private.staff_capacity enable row level security;
revoke all on tnc_private.staff_capacity from public,anon,authenticated;

create function tnc_private.staff_capacity_workspace(cid uuid, period text, change jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  target date; current_month date:=date_trunc('month',now() at time zone 'Europe/Berlin')::date;
  platform text:=public.tnc_admin_role(); person uuid; prior uuid; h numeric; cost numeric;
begin
  if auth.uid() is null or (platform is not null and (platform<>'owner' or change is not null))
    or (platform is null and not exists(select from public.company_members
         where company_id=cid and user_id=auth.uid() and role='leitung'))
    or not exists(select from public.companies where id=cid)
    then raise exception 'Keine Berechtigung.' using errcode='42501'; end if;
  if period is null or period !~ '^[0-9]{4}-(0[1-9]|1[0-2])$' then raise exception 'Ungültiger Planmonat.'; end if;
  target:=(period||'-01')::date;
  if change is not null then
    if target<current_month then raise exception 'Abgeschlossene Monate sind gesperrt.'; end if;
    if jsonb_typeof(change)<>'object' or not (change ?& array['employeeId','version','hours','fixedCost']) then
      raise exception 'Bitte die Planwerte prüfen.'; end if;
    person:=(change->>'employeeId')::uuid;
    perform 1 from tnc_private.job_staff where company_id=cid and id=person and not archived for update;
    if not found then raise exception 'Diese Person ist nicht aktiv.'; end if;
    select version into prior from tnc_private.staff_capacity where company_id=cid and employee_id=person
      and effective_month<=target order by effective_month desc limit 1;
    if prior is distinct from (change->>'version')::uuid then
      raise exception 'Die Planwerte wurden zwischenzeitlich geändert. Bitte neu öffnen.'; end if;
    if change->>'hours' is not null then h:=tnc_private.job_number(change->'hours',0,744); end if;
    if change->>'fixedCost' is not null then cost:=tnc_private.job_number(change->'fixedCost',0,10000000); end if;
    insert into tnc_private.staff_capacity(company_id,employee_id,effective_month,hours,fixed_cost)
      values(cid,person,target,h,cost)
      on conflict (company_id,employee_id,effective_month) do update
        set hours=excluded.hours,fixed_cost=excluded.fixed_cost,version=excluded.version;
  end if;
  return jsonb_build_object('companyId',cid,'month',period,
    'nationalHolidays',tnc_private.payroll_holidays(extract(year from target)::int,'DE'),
    'values',coalesce((select jsonb_agg(jsonb_build_object('employeeId',employee_id,'from',to_char(effective_month,'YYYY-MM'),
      'hours',hours,'fixedCost',fixed_cost,'version',version)) from (
        select distinct on (employee_id) * from tnc_private.staff_capacity where company_id=cid and effective_month<=target
        order by employee_id,effective_month desc
    ) selected),'[]'::jsonb));
end;
$$;
create function public.tnc_staff_capacity(p_company_id uuid,p_month text,p_change jsonb default null)
returns jsonb language sql security invoker set search_path='' as $$
  select tnc_private.staff_capacity_workspace(p_company_id,p_month,p_change);
$$;
revoke all on function tnc_private.staff_capacity_workspace(uuid,text,jsonb),public.tnc_staff_capacity(uuid,text,jsonb)
  from public,anon,authenticated;
grant execute on function tnc_private.staff_capacity_workspace(uuid,text,jsonb),public.tnc_staff_capacity(uuid,text,jsonb) to authenticated;
notify pgrst,'reload schema';
