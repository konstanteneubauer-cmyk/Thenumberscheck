create function tnc_private.delete_team_reader(p_branch_id uuid, p_user_id uuid) returns void language plpgsql security definer set search_path = '' as $$
declare company uuid;
begin
 if auth.uid() is null or auth.uid() = p_user_id then raise insufficient_privilege; end if;
 select b.company_id into company from public.branches b
 join public.company_members chief on chief.company_id=b.company_id and chief.user_id=auth.uid() and chief.role='leitung'
 join public.branch_members bm on bm.branch_id=b.id and bm.user_id=p_user_id
 join public.company_members target on target.company_id=b.company_id and target.user_id=p_user_id and target.role='filialleiter'
 join auth.users u on u.id=p_user_id and u.email like 'reader-%@readers.tnc.invalid'
 where b.id=p_branch_id for update of u,chief,bm,target;
 if company is null or exists(select from tnc_private.platform_admins where user_id=p_user_id)
 or exists(select from public.company_members where user_id=p_user_id and (company_id<>company or role<>'filialleiter'))
 or exists(select from public.branch_members where user_id=p_user_id and branch_id<>p_branch_id)
 then raise insufficient_privilege; end if;
 delete from public.branch_members where user_id=p_user_id and branch_id=p_branch_id;
 delete from public.company_members where user_id=p_user_id and company_id=company and role='filialleiter';
 delete from auth.users where id=p_user_id;
end $$;
create function public.tnc_delete_team_reader(p_branch_id uuid, p_user_id uuid) returns void language sql security invoker set search_path='' as $$select tnc_private.delete_team_reader(p_branch_id,p_user_id)$$;
revoke all on function public.tnc_delete_team_reader(uuid,uuid),tnc_private.delete_team_reader(uuid,uuid) from public,anon;
grant execute on function public.tnc_delete_team_reader(uuid,uuid),tnc_private.delete_team_reader(uuid,uuid) to authenticated;
