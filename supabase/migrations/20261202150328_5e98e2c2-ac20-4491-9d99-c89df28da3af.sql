CREATE OR REPLACE FUNCTION tnc_private.tnc_team_prepare_password_reset(p_user_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_company_id uuid;
BEGIN
  SELECT b.company_id INTO v_company_id
  FROM public.branch_members bm
  JOIN public.branches b ON b.id = bm.branch_id
  JOIN public.company_members leader ON leader.company_id = b.company_id AND leader.user_id = auth.uid() AND leader.role = 'leitung'
  JOIN public.company_members target ON target.company_id = b.company_id AND target.user_id = bm.user_id AND target.role = 'filialleiter'
  WHERE bm.user_id = p_user_id AND bm.active = true
    AND NOT EXISTS (SELECT 1 FROM tnc_private.platform_admins pa WHERE pa.user_id = bm.user_id)
    AND NOT EXISTS (SELECT 1 FROM public.company_members other WHERE other.user_id = bm.user_id AND other.role <> 'filialleiter')
  ORDER BY b.created_at, b.id
  LIMIT 1;

  IF v_company_id IS NULL THEN
    RAISE EXCEPTION 'reader not found';
  END IF;

  UPDATE public.branch_members bm
  SET must_change_password = true, password_changed_at = NULL
  FROM public.branches b
  WHERE b.id = bm.branch_id AND b.company_id = v_company_id
    AND bm.user_id = p_user_id AND bm.active = true;
END;
$$;

CREATE OR REPLACE FUNCTION tnc_private.tnc_team_revoke_reader(p_user_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_company_id uuid;
BEGIN
  SELECT b.company_id INTO v_company_id
  FROM public.branch_members bm
  JOIN public.branches b ON b.id = bm.branch_id
  JOIN public.company_members leader ON leader.company_id = b.company_id AND leader.user_id = auth.uid() AND leader.role = 'leitung'
  JOIN public.company_members target ON target.company_id = b.company_id AND target.user_id = bm.user_id AND target.role = 'filialleiter'
  WHERE bm.user_id = p_user_id AND bm.active = true
    AND NOT EXISTS (SELECT 1 FROM tnc_private.platform_admins pa WHERE pa.user_id = bm.user_id)
    AND NOT EXISTS (SELECT 1 FROM public.company_members other WHERE other.user_id = bm.user_id AND other.role <> 'filialleiter')
  ORDER BY b.created_at, b.id
  LIMIT 1;

  IF v_company_id IS NULL THEN
    RAISE EXCEPTION 'reader not found';
  END IF;

  UPDATE public.branch_members bm
  SET active = false, revoked_at = now(), must_change_password = true
  FROM public.branches b
  WHERE b.id = bm.branch_id AND b.company_id = v_company_id
    AND bm.user_id = p_user_id AND bm.active = true;
END;
$$;

REVOKE ALL ON FUNCTION
  tnc_private.tnc_team_prepare_password_reset(uuid),
  tnc_private.tnc_team_revoke_reader(uuid)
FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION
  tnc_private.tnc_team_prepare_password_reset(uuid),
  tnc_private.tnc_team_revoke_reader(uuid)
TO authenticated, service_role;