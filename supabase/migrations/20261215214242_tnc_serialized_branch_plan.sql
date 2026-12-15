-- Coordinate single-site inserts with the revision checked by plan edits.
-- Lock in the same order as tnc_save_company_settings. No setup revision is
-- advanced by an insert, so a batch can keep using its original snapshot.
create function public.tnc_register_branch(
  p_company_id uuid, p_expected_updated_at timestamptz, p_branch jsonb
) returns jsonb
language plpgsql security invoker set search_path = ''
as $register$
declare
  revision timestamptz;
  saved public.branches%rowtype;
begin
  if auth.uid() is null or not exists (
    select 1 from public.company_members cm where cm.company_id = p_company_id
      and cm.user_id = auth.uid() and cm.role = 'leitung'
  ) then
    raise exception 'Kein Zugriff' using errcode = '42501';
  end if;
  if nullif(btrim(p_branch->>'name'), '') is null
    or jsonb_typeof(p_branch->'capacity_counts') is distinct from 'object'
    or (p_branch ? 'company_id' and (p_branch->>'company_id')::uuid is distinct from p_company_id) then
    raise exception 'Standortdaten prüfen' using errcode = '22023';
  end if;

  perform 1 from public.companies where id = p_company_id for update;
  if not found then raise exception 'Kein Zugriff' using errcode = '42501'; end if;
  select s.updated_at into revision from public.company_setup s
    where s.company_id = p_company_id for update;
  if found is distinct from (p_expected_updated_at is not null)
    or revision is distinct from p_expected_updated_at then
    raise exception 'Standortplanung geändert' using errcode = '40001';
  end if;
  insert into public.branches (id, company_id, name, city, postal_code, area_sqm, capacity_counts)
  values (
    coalesce((p_branch->>'id')::uuid, gen_random_uuid()), p_company_id,
    btrim(p_branch->>'name'), p_branch->>'city', p_branch->>'postal_code',
    (p_branch->>'area_sqm')::numeric, p_branch->'capacity_counts'
  ) returning * into saved;
  return to_jsonb(saved);
end;
$register$;
revoke all on function public.tnc_register_branch(uuid,timestamptz,jsonb) from public, anon, authenticated;
grant execute on function public.tnc_register_branch(uuid,timestamptz,jsonb) to authenticated;

-- When registration wins the lock, recheck the plan inside its actual write.
-- A registered draft still present in the new plan must count only once.
create function tnc_private.tnc_check_branch_plan()
returns trigger language plpgsql security invoker set search_path = ''
as $plan$
declare
  drafts jsonb;
  required_count bigint;
begin
  if new.planned_branch_count is null or
     (new.branch_drafts is not distinct from old.branch_drafts
      and new.planned_branch_count >= old.planned_branch_count) then
    return new;
  end if;
  drafts := case when jsonb_typeof(new.branch_drafts) = 'array'
    then new.branch_drafts else new.branch_drafts->'drafts' end;
  select count(*) into required_count from (
    select b.id::text from public.branches b where b.company_id = new.company_id
    union
    select d->>'id' from jsonb_array_elements(
      case when jsonb_typeof(drafts) = 'array' then drafts else '[]'::jsonb end
    ) d where d->>'id' is not null
  ) plan_ids;
  if required_count > new.planned_branch_count then
    raise exception 'Standortplanung geändert' using errcode = '40001';
  end if;
  return new;
end;
$plan$;
revoke all on function tnc_private.tnc_check_branch_plan() from public, anon, authenticated;
create trigger tnc_check_branch_plan before update of planned_branch_count, branch_drafts
  on public.company_setup for each row execute function tnc_private.tnc_check_branch_plan();
notify pgrst, 'reload schema';
