-- Only extend SELECT. The existing leader policy also protects writes,
-- so do not make platform admins company leaders.
create policy purchases_read_administrator on public.purchases
  for select to authenticated using ((select public.tnc_is_platform_admin()));
create policy order_plans_read_administrator on public.order_plans
  for select to authenticated using ((select public.tnc_is_platform_admin()));
create policy supplier_shipping_quotes_read_administrator on public.supplier_shipping_quotes
  for select to authenticated using ((select public.tnc_is_platform_admin()));
create policy closure_periods_read_administrator on public.closure_periods
  for select to authenticated using ((select public.tnc_is_platform_admin()));

-- Match the customer team roster, without exposing other companies, credentials
-- or membership tables directly. Keep authenticated callers in their own session.
create function tnc_private.admin_team_workspace(p_company_id uuid)
returns jsonb language plpgsql stable security definer set search_path = ''
as $$
declare
  company_name text;
begin
  if auth.uid() is null or not coalesce(public.tnc_is_platform_admin(), false) then
    raise exception 'Kein Zugriff' using errcode = '42501';
  end if;
  select c.name into company_name from public.companies c where c.id = p_company_id;
  if not found then
    raise exception 'Unternehmen nicht verfügbar' using errcode = '42501';
  end if;

  return jsonb_build_object(
    'company', jsonb_build_object('id', p_company_id, 'name', company_name),
    -- A personal alias is unambiguous only for a single company leader.
    'leader_alias', (
      select case when count(*) = 1 then min(a.alias) end
      from public.company_members cm
      left join tnc_private.login_aliases a on a.user_id = cm.user_id
      where cm.company_id = p_company_id and cm.role = 'leitung'
        and not exists (select 1 from tnc_private.platform_admins pa where pa.user_id = cm.user_id)
    ),
    'branches', (
      select coalesce(jsonb_agg(jsonb_build_object(
        'id', b.id, 'company_id', b.company_id, 'name', b.name,
        'city', b.city, 'postal_code', b.postal_code
      ) order by b.name, b.id), '[]'::jsonb)
      from public.branches b where b.company_id = p_company_id
    ),
    'readers', (
      select coalesce(jsonb_agg(jsonb_build_object(
        'user_id', bm.user_id, 'alias', a.alias, 'branch_id', b.id, 'branch_name', b.name,
        'active', bm.active, 'must_change_password', bm.must_change_password,
        'created_at', bm.created_at, 'revoked_at', bm.revoked_at
      ) order by b.name, lower(coalesce(a.alias, '')), bm.user_id), '[]'::jsonb)
      from public.branches b
      join public.branch_members bm on bm.branch_id = b.id
      join public.company_members cm on cm.user_id = bm.user_id
        and cm.company_id = b.company_id and cm.role = 'filialleiter'
      left join tnc_private.login_aliases a on a.user_id = bm.user_id
      where b.company_id = p_company_id
        and not exists (select 1 from tnc_private.platform_admins pa where pa.user_id = bm.user_id)
        and not exists (select 1 from public.company_members other
                        where other.user_id = bm.user_id and other.role <> 'filialleiter')
    )
  );
end;
$$;

create function public.tnc_admin_team_workspace(p_company_id uuid)
returns jsonb language sql stable security invoker set search_path = ''
as $$ select tnc_private.admin_team_workspace(p_company_id) $$;

revoke all on function tnc_private.admin_team_workspace(uuid) from public, anon, authenticated;
revoke all on function public.tnc_admin_team_workspace(uuid) from public, anon, authenticated;
grant execute on function tnc_private.admin_team_workspace(uuid) to authenticated;
grant execute on function public.tnc_admin_team_workspace(uuid) to authenticated;
