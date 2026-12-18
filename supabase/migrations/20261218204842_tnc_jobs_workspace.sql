-- Personnel data stays outside both the public Data API and shared meter settings.
create table tnc_private.job_rates (
  company_id uuid primary key references public.companies(id) on delete cascade,
  config jsonb not null,
  hourly numeric not null check (hourly > 0),
  revision integer not null default 1
);
create table tnc_private.job_staff (
  company_id uuid not null references public.companies(id) on delete cascade,
  id uuid not null,
  full_name text not null,
  job_role text not null default '',
  reader_id uuid references auth.users(id) on delete set null,
  hourly numeric check (hourly > 0),
  archived boolean not null default false,
  revision integer not null default 1,
  primary key (company_id, id)
);
create unique index job_linked_reader on tnc_private.job_staff (company_id,reader_id)
  where reader_id is not null and not archived;
create index job_staff_reader on tnc_private.job_staff(reader_id) where reader_id is not null;
create table tnc_private.jobs (
  company_id uuid not null references public.companies(id) on delete cascade,
  id uuid not null,
  service_day date not null,
  site text not null,
  task text not null,
  plan jsonb not null,
  actual jsonb,
  cancelled boolean not null default false,
  revision integer not null default 1,
  primary key(company_id, id)
);
create index jobs_by_date on tnc_private.jobs(company_id,service_day);
alter table tnc_private.job_rates enable row level security;
alter table tnc_private.job_staff enable row level security;
alter table tnc_private.jobs enable row level security;
revoke all on tnc_private.job_rates, tnc_private.job_staff, tnc_private.jobs from public, anon, authenticated;

-- Only the private entry point below has table privileges. Its helpers are not API calls.
create function tnc_private.job_number(v jsonb, lo numeric, hi numeric, decimals int default 2)
returns numeric language plpgsql immutable set search_path = '' as $$
declare n numeric;
begin
  if jsonb_typeof(v) is distinct from 'number' then raise exception 'Zahlenwert fehlt.'; end if;
  n := v::numeric;
  if n <> round(n, decimals) or n not between lo and hi then raise exception 'Zahlenwert außerhalb des gültigen Bereichs.'; end if;
  return n;
end;
$$;

create function tnc_private.job_hourly_rate(c jsonb)
returns numeric language plpgsql immutable set search_path = '' as $$
declare
  m numeric; w numeric; d numeric; days_off numeric; hours numeric; result numeric;
begin
  if c->>'mode' = 'manual' then
    return tnc_private.job_number(c->'manual',0.01,1000000);
  elsif coalesce(c->>'mode','') not in ('gross','total') then
    raise exception 'Bitte eine Berechnungsmethode wählen.';
  end if;
  m := tnc_private.job_number(c->'monthly',0.01,1000000);
  if c->>'mode' = 'gross' then
    m := round(m * (1 + tnc_private.job_number(c->'surcharge',0,1000)/100),2);
  end if;
  d := tnc_private.job_number(c->'daysPerWeek',1,7,0);
  w := tnc_private.job_number(c->'weekly',0.01,d*24);
  days_off := tnc_private.job_number(c->'vacation',0,366,0)
    + tnc_private.job_number(c->'holidays',0,366,0)
    + tnc_private.job_number(c->'sick',0,366,0);
  hours := round(w * (52*d-days_off)/d,2) - tnc_private.job_number(c->'otherHours',0,8736);
  if hours <= 0 then raise exception 'Keine produktiven Stunden verfügbar.'; end if;
  result := round(m*12/hours,2);
  return tnc_private.job_number(to_jsonb(result),0.01,1000000);
end;
$$;

-- Rebuild the labor lines from the company's own roster. Once saved, a person's
-- original rate belongs to this job, even after a later pay rise or archival.
create function tnc_private.checked_job_estimate(
  cid uuid, proposed jsonb, old_plan jsonb, old_actual jsonb
) returns jsonb language plpgsql stable set search_path = '' as $$
declare
  line jsonb; worker uuid; caption text; hourly numeric; hrs numeric; revenue numeric;
  qty numeric; price numeric; seen uuid[] := '{}';
  labor jsonb := '[]'; items jsonb := '[]';
begin
  if jsonb_typeof(proposed->'labor') is distinct from 'array'
     or jsonb_typeof(proposed->'expenses') is distinct from 'array'
     or jsonb_array_length(proposed->'labor') not between 1 and 100
     or jsonb_array_length(proposed->'expenses') > 200 then
    raise exception 'Bitte Mitarbeiter und Kostenpositionen prüfen.';
  end if;
  revenue := tnc_private.job_number(proposed->'revenue',0,100000000);
  for line in select * from jsonb_array_elements(proposed->'labor') loop
    worker := (line->>'employeeId')::uuid;
    hrs := tnc_private.job_number(line->'hours',0.01,24);
    if worker is null or worker=any(seen) then raise exception 'Mitarbeiter fehlt oder ist doppelt eingetragen.'; end if;
    seen := array_append(seen,worker);
    select x->>'name', (x->>'rate')::numeric into caption,hourly
    from jsonb_array_elements(coalesce(old_actual->'labor','[]') || coalesce(old_plan->'labor','[]')) x
    where x->>'employeeId'=worker::text limit 1;
    if not found then
      select s.full_name,coalesce(s.hourly,r.hourly) into caption,hourly
      from tnc_private.job_staff s left join tnc_private.job_rates r using(company_id)
      where s.company_id=cid and s.id=worker and not s.archived;
    end if;
    if hourly is null then raise exception 'Mitarbeiter oder Stundensatz fehlt. Bitte das Team prüfen.'; end if;
    if hourly is distinct from tnc_private.job_number(line->'rate',0.01,1000000)
       or caption is distinct from line->>'name' then
      raise exception 'Mitarbeiterdaten haben sich geändert. Bitte neu laden.';
    end if;
    labor := labor || jsonb_build_object('employeeId',worker,'hours',hrs,'rate',hourly,'name',caption);
  end loop;
  for line in select * from jsonb_array_elements(proposed->'expenses') loop
    caption := btrim(line->>'name');
    qty := tnc_private.job_number(line->'quantity',0.01,100000);
    price := tnc_private.job_number(line->'price',0,1000000);
    if coalesce(line->>'kind','') not in ('equipment','travel','material','other')
       or coalesce(length(caption),0) not between 1 and 120 or round(qty*price,2)>100000000 then
      raise exception 'Kostenposition ungültig.';
    end if;
    items := items || jsonb_build_object('kind',line->>'kind','name',caption,'quantity',qty,'price',price);
  end loop;
  return jsonb_build_object('revenue',revenue,'labor',labor,'expenses',items);
end;
$$;

create function tnc_private.jobs_workspace(p_company_id uuid, p_action jsonb, p_month text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  cid constant uuid := p_company_id;
  today constant date := (statement_timestamp() at time zone 'Europe/Berlin')::date;
  month_start constant date := date_trunc('month',today)::date;
  target date;
  op text := p_action->>'kind';
  body jsonb; rev int; rid uuid; linked uuid; val numeric; offboard boolean;
  person tnc_private.job_staff%rowtype;
  entry tnc_private.jobs%rowtype;
  cost_data jsonb; service_date date;
  conflict constant text := 'Zwischenzeitlich geändert. Bitte neu laden.';
begin
  if auth.uid() is null or not exists (
    select 1 from public.company_members cm
    where cm.company_id=cid and cm.user_id=auth.uid() and cm.role='leitung'
  ) then raise exception 'Nur für die Unternehmensleitung.' using errcode='42501'; end if;

  if p_month is not null then
    if p_month !~ '^[0-9]{4}-(0[1-9]|1[0-2])$' then raise exception 'Ungültiger Monat.'; end if;
    target := (p_month || '-01')::date;
  end if;
  if p_action is not null then
    if octet_length(p_action::text)>524288 then raise exception 'Zu viele Daten.'; end if;
    -- Serialize only writes for this company, including the rate lookup in a new plan.
    perform pg_advisory_xact_lock(hashtextextended('tnc-jobs:'||cid::text,0));
    body := case op when 'employee' then p_action->'employee' when 'plan' then p_action->'job'
      when 'actual' then p_action->'job' else p_action end;
    rev := tnc_private.job_number(body->'version',0,2147483646,0)::int;
    if op = 'rate' then
      if octet_length((body->'config')::text)>1500 then raise exception 'Konfiguration ungültig.'; end if;
      val := tnc_private.job_hourly_rate(body->'config');
      if exists (select 1 from jsonb_object_keys(body->'config') k where k not in
        ('mode','manual','monthly','surcharge','weekly','daysPerWeek','holidays','vacation','sick','otherHours')
        or (k<>'mode' and jsonb_typeof(body->'config'->k)<>'number')) then
        raise exception 'Konfiguration ungültig.';
      end if;
      if rev=0 then
        insert into tnc_private.job_rates(company_id,config,hourly) values(cid,body->'config',val)
          on conflict do nothing;
      else
        update tnc_private.job_rates set config=body->'config',hourly=val,revision=rev+1
          where company_id=cid and revision=rev;
      end if;
      if not found then raise exception '%',conflict; end if;
    elsif op = 'employee' then
      rid := (body->>'id')::uuid;
      linked := (body->>'readerId')::uuid;
      if rid is null or coalesce(length(btrim(body->>'name')),0) not between 1 and 120
          or length(coalesce(body->>'role',''))>120
          or jsonb_typeof(body->'archived') is distinct from 'boolean'
          or not (body ? 'rate') then raise exception 'Mitarbeiterdaten unvollständig.'; end if;
      offboard := (body->>'archived')::boolean;
      if body->>'rate' is not null then
        val := tnc_private.job_number(body->'rate',0.01,1000000);
      end if;
      select * into person from tnc_private.job_staff where company_id=cid and id=rid;
      if coalesce(person.revision,0)<>rev then raise exception '%',conflict; end if;
      if linked is not null and not exists(
        select 1 from public.company_members cm
        join public.branch_members bm on bm.user_id=cm.user_id
        join public.branches b on b.id=bm.branch_id and b.company_id=cm.company_id
        where cm.company_id=cid and cm.role='filialleiter' and cm.user_id=linked and bm.active and bm.revoked_at is null
      ) then
        if linked = person.reader_id then linked := null;
        else raise exception 'Dieser Ableser ist nicht verfügbar.'; end if;
      end if;
      if linked is not null and not offboard and exists (
        select 1 from tnc_private.job_staff where company_id=cid and reader_id=linked and not archived and id<>rid
      ) then raise exception 'Dieser Ableser ist bereits einem Mitarbeiter zugeordnet.'; end if;
      insert into tnc_private.job_staff(company_id,id,full_name,job_role,reader_id,hourly,archived,revision)
        values(cid,rid,btrim(body->>'name'),btrim(coalesce(body->>'role','')),linked,val,offboard,rev+1)
        on conflict (company_id,id) do update set full_name=excluded.full_name,job_role=excluded.job_role,
          reader_id=excluded.reader_id,hourly=excluded.hourly,archived=excluded.archived,revision=excluded.revision;
    elsif op in ('plan','actual','cancel') then
      rid := (body->>'id')::uuid;
      select * into entry from tnc_private.jobs where company_id=cid and id=rid;
      if rid is null or coalesce(entry.revision,0)<>rev or entry.cancelled
         or (op<>'plan' and entry.id is null) then raise exception '%',conflict; end if;
      if entry.service_day < month_start then raise exception 'Der Monat ist bereits abgeschlossen.'; end if;
      if op='plan' then
        service_date := (body->>'date')::date;
        if entry.actual is not null then raise exception 'Bei erfassten Ist-Werten bleibt der Plan unverändert.'; end if;
        if service_date is null or service_date<month_start or service_date>date '9999-12-31'
          or coalesce(length(btrim(body->>'site')),0) not between 1 and 160
          or coalesce(length(btrim(body->>'task')),0) not between 1 and 160 then
          raise exception 'Bitte Einsatzdatum, Ort und Tätigkeit prüfen.';
        end if;
        cost_data := tnc_private.checked_job_estimate(cid,body->'plan',entry.plan,null);
        insert into tnc_private.jobs(company_id,id,service_day,site,task,plan,revision)
          values(cid,rid,service_date,btrim(body->>'site'),btrim(body->>'task'),cost_data,rev+1)
          on conflict(company_id,id) do update set service_day=excluded.service_day,site=excluded.site,
            task=excluded.task,plan=excluded.plan,revision=excluded.revision;
        target := date_trunc('month',service_date)::date;
      elsif op='actual' then
        if entry.service_day>today then raise exception 'Ist-Werte sind erst ab dem Einsatztag möglich.'; end if;
        cost_data := tnc_private.checked_job_estimate(cid,body->'actual',entry.plan,entry.actual);
        update tnc_private.jobs set actual=cost_data,revision=rev+1 where company_id=cid and id=rid;
        target := date_trunc('month',entry.service_day)::date;
      else
        if entry.actual is not null then raise exception 'Dieser Einsatz hat bereits Ist-Werte.'; end if;
        update tnc_private.jobs set cancelled=true,revision=rev+1 where company_id=cid and id=rid;
      end if;
    else raise exception 'Unbekannte Aktion.'; end if;
  end if;

  return jsonb_build_object(
    'companyId',cid, 'config',r.config,'configVersion',coalesce(r.revision,0),'rate',r.hourly,
    'employees',coalesce((
      select jsonb_agg(jsonb_build_object('id',s.id,'name',s.full_name,'role',s.job_role,
        'readerId',s.reader_id,'rate',s.hourly,'archived',s.archived,'version',s.revision) order by s.full_name,s.id)
      from tnc_private.job_staff s where s.company_id=cid
    ),'[]'::jsonb),
    'jobs',coalesce((
      select jsonb_agg(jsonb_build_object('id',j.id,'site',j.site,'task',j.task,'date',j.service_day,
        'plan',j.plan,'actual',j.actual,'version',j.revision) order by j.service_day,j.site,j.id)
      from tnc_private.jobs j where target is not null and j.company_id=cid and not j.cancelled
        and j.service_day>=month_start-interval '13 months' and j.service_day>=target
        and j.service_day<(target+interval '1 month')::date
    ),'[]'::jsonb)
  ) from (values(cid)) as c(company_id)
    left join tnc_private.job_rates r using(company_id);
end;
$$;

create function public.tnc_jobs_workspace(p_company_id uuid,p_action jsonb default null,p_month text default null)
returns jsonb language sql security invoker set search_path = '' as $$
  select tnc_private.jobs_workspace(p_company_id,p_action,p_month);
$$;

revoke all on function tnc_private.job_number(jsonb,numeric,numeric,int),tnc_private.job_hourly_rate(jsonb),
  tnc_private.checked_job_estimate(uuid,jsonb,jsonb,jsonb),tnc_private.jobs_workspace(uuid,jsonb,text),
  public.tnc_jobs_workspace(uuid,jsonb,text) from public,anon,authenticated;
grant execute on function tnc_private.jobs_workspace(uuid,jsonb,text),public.tnc_jobs_workspace(uuid,jsonb,text)
  to authenticated;

-- Same rolling calendar window as readings. No edits to existing history jobs.
select cron.schedule('tnc-jobs-14-months','5 22,23 * * *', $purge$
  delete from tnc_private.jobs where service_day <
    (date_trunc('month',now() at time zone 'Europe/Berlin') - interval '13 months')::date
$purge$);
notify pgrst, 'reload schema';
