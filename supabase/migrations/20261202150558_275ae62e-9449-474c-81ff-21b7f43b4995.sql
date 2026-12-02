DROP FUNCTION IF EXISTS public.tnc_team_finalize_create(uuid, uuid, text);
DROP FUNCTION IF EXISTS tnc_private.tnc_team_finalize_create(uuid, uuid, text);

CREATE FUNCTION tnc_private.tnc_team_finalize_create(p_leader_user_id uuid, p_user_id uuid, p_branch_id uuid, p_alias text)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_company_id uuid;
  v_alias text := trim(coalesce(p_alias, ''));
BEGIN
  IF p_leader_user_id IS NULL THEN
    RAISE EXCEPTION 'team forbidden' USING ERRCODE = '42501';
  END IF;

  SELECT b.company_id INTO v_company_id
  FROM public.branches b
  JOIN public.company_members cm ON cm.company_id = b.company_id AND cm.user_id = p_leader_user_id AND cm.role = 'leitung'
  WHERE b.id = p_branch_id;

  IF v_company_id IS NULL THEN
    RAISE EXCEPTION 'team forbidden' USING ERRCODE = '42501';
  END IF;
  IF v_alias !~ '^[A-Za-z0-9._-]{3,30}$' THEN
    RAISE EXCEPTION 'invalid alias';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM auth.users u
    WHERE u.id = p_user_id
      AND lower(u.email) LIKE '%@readers.tnc.invalid'
      AND u.raw_user_meta_data ->> 'tnc_reader_account' = 'true'
  ) THEN
    RAISE EXCEPTION 'invalid reader account';
  END IF;
  IF EXISTS (SELECT 1 FROM public.company_members cm WHERE cm.user_id = p_user_id)
     OR EXISTS (SELECT 1 FROM public.branch_members bm WHERE bm.user_id = p_user_id)
     OR EXISTS (SELECT 1 FROM public.registration_requests rr WHERE rr.user_id = p_user_id)
     OR EXISTS (SELECT 1 FROM tnc_private.platform_admins pa WHERE pa.user_id = p_user_id)
     OR EXISTS (SELECT 1 FROM tnc_private.admin_invitations i WHERE i.invited_user_id = p_user_id OR i.activated_user_id = p_user_id) THEN
    RAISE EXCEPTION 'invalid reader account';
  END IF;
  IF EXISTS (SELECT 1 FROM tnc_private.login_aliases a WHERE lower(a.alias) = lower(v_alias))
     OR EXISTS (SELECT 1 FROM tnc_private.admin_invitations i WHERE i.revoked_at IS NULL AND lower(i.alias) = lower(v_alias)) THEN
    RAISE EXCEPTION 'alias unavailable';
  END IF;

  INSERT INTO tnc_private.login_aliases (user_id, alias) VALUES (p_user_id, v_alias);
  INSERT INTO public.company_members (company_id, user_id, role) VALUES (v_company_id, p_user_id, 'filialleiter');
  INSERT INTO public.branch_members (branch_id, user_id, active, must_change_password, created_by)
  VALUES (p_branch_id, p_user_id, true, true, p_leader_user_id);
EXCEPTION WHEN unique_violation THEN
  RAISE EXCEPTION 'alias unavailable';
END;
$$;

CREATE FUNCTION public.tnc_team_finalize_create(p_leader_user_id uuid, p_user_id uuid, p_branch_id uuid, p_alias text)
RETURNS void
LANGUAGE plpgsql
SET search_path = ''
AS $$ BEGIN PERFORM tnc_private.tnc_team_finalize_create(p_leader_user_id, p_user_id, p_branch_id, p_alias); END; $$;

REVOKE ALL ON FUNCTION public.tnc_team_finalize_create(uuid, uuid, uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.tnc_team_finalize_create(uuid, uuid, uuid, text) TO service_role;
REVOKE ALL ON FUNCTION tnc_private.tnc_team_finalize_create(uuid, uuid, uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION tnc_private.tnc_team_finalize_create(uuid, uuid, uuid, text) TO service_role;