CREATE OR REPLACE FUNCTION tnc_private.tnc_owner_update_deputy_alias(p_user_id uuid, p_alias text)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_alias text := trim(coalesce(p_alias, ''));
  v_is_deputy boolean;
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM tnc_private.platform_admins p
    WHERE p.user_id = auth.uid() AND p.admin_role = 'owner'
  ) THEN
    RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501';
  END IF;

  IF p_user_id IS NULL THEN
    RAISE EXCEPTION 'deputy not found';
  END IF;

  IF EXISTS (
    SELECT 1 FROM tnc_private.platform_admins p
    WHERE p.user_id = p_user_id AND p.admin_role = 'owner'
  ) THEN
    RAISE EXCEPTION 'owner is protected' USING ERRCODE = '42501';
  END IF;

  IF v_alias !~ '^[A-Za-z0-9._-]{3,30}$' THEN
    RAISE EXCEPTION 'invalid alias';
  END IF;

  SELECT (
    EXISTS (SELECT 1 FROM tnc_private.platform_admins WHERE user_id = p_user_id AND admin_role = 'deputy')
    OR EXISTS (
      SELECT 1 FROM tnc_private.admin_invitations
      WHERE (invited_user_id = p_user_id OR activated_user_id = p_user_id)
        AND revoked_at IS NULL
    )
  ) INTO v_is_deputy;

  IF NOT v_is_deputy THEN
    RAISE EXCEPTION 'deputy not found';
  END IF;

  IF EXISTS (
    SELECT 1 FROM tnc_private.admin_invitations i
    WHERE i.revoked_at IS NULL
      AND lower(i.alias) = lower(v_alias)
      AND coalesce(i.activated_user_id, i.invited_user_id) IS DISTINCT FROM p_user_id
  ) THEN
    RAISE EXCEPTION 'alias unavailable';
  END IF;

  INSERT INTO tnc_private.login_aliases (user_id, alias)
  VALUES (p_user_id, v_alias)
  ON CONFLICT (user_id) DO UPDATE SET alias = EXCLUDED.alias;

  UPDATE tnc_private.admin_invitations
  SET alias = v_alias
  WHERE revoked_at IS NULL
    AND (invited_user_id = p_user_id OR activated_user_id = p_user_id);
EXCEPTION WHEN unique_violation THEN
  RAISE EXCEPTION 'alias unavailable';
END;
$$;

CREATE OR REPLACE FUNCTION tnc_private.tnc_owner_prepare_delete_deputy(p_user_id uuid)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_is_deputy boolean;
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM tnc_private.platform_admins p
    WHERE p.user_id = auth.uid() AND p.admin_role = 'owner'
  ) THEN
    RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501';
  END IF;

  IF p_user_id IS NULL OR p_user_id = auth.uid() THEN
    RAISE EXCEPTION 'owner is protected' USING ERRCODE = '42501';
  END IF;

  IF EXISTS (
    SELECT 1 FROM tnc_private.platform_admins p
    WHERE p.user_id = p_user_id AND p.admin_role = 'owner'
  ) THEN
    RAISE EXCEPTION 'owner is protected' USING ERRCODE = '42501';
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.company_members cm
    WHERE cm.user_id = p_user_id
  ) THEN
    RAISE EXCEPTION 'target is not a deputy' USING ERRCODE = '42501';
  END IF;

  SELECT (
    EXISTS (SELECT 1 FROM tnc_private.platform_admins WHERE user_id = p_user_id AND admin_role = 'deputy')
    OR EXISTS (
      SELECT 1 FROM tnc_private.admin_invitations
      WHERE invited_user_id = p_user_id OR activated_user_id = p_user_id
    )
  ) INTO v_is_deputy;

  IF NOT v_is_deputy THEN
    RAISE EXCEPTION 'deputy not found';
  END IF;

  DELETE FROM tnc_private.platform_admins
  WHERE user_id = p_user_id AND admin_role = 'deputy';

  DELETE FROM tnc_private.login_aliases
  WHERE user_id = p_user_id;

  UPDATE tnc_private.admin_invitations
  SET revoked_at = COALESCE(revoked_at, now()),
      revoked_by = COALESCE(revoked_by, auth.uid())
  WHERE invited_user_id = p_user_id OR activated_user_id = p_user_id;

  RETURN true;
END;
$$;

REVOKE ALL ON FUNCTION
  tnc_private.tnc_owner_update_deputy_alias(uuid, text),
  tnc_private.tnc_owner_prepare_delete_deputy(uuid)
FROM PUBLIC;

GRANT USAGE ON SCHEMA tnc_private TO authenticated;
GRANT EXECUTE ON FUNCTION
  tnc_private.tnc_owner_update_deputy_alias(uuid, text),
  tnc_private.tnc_owner_prepare_delete_deputy(uuid)
TO authenticated;

CREATE OR REPLACE FUNCTION public.tnc_owner_update_deputy_alias(p_user_id uuid, p_alias text)
RETURNS void
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
BEGIN
  PERFORM tnc_private.tnc_owner_update_deputy_alias(p_user_id, p_alias);
END;
$$;

CREATE OR REPLACE FUNCTION public.tnc_owner_prepare_delete_deputy(p_user_id uuid)
RETURNS boolean
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
BEGIN
  RETURN tnc_private.tnc_owner_prepare_delete_deputy(p_user_id);
END;
$$;

REVOKE ALL ON FUNCTION
  public.tnc_owner_update_deputy_alias(uuid, text),
  public.tnc_owner_prepare_delete_deputy(uuid)
FROM PUBLIC;

GRANT EXECUTE ON FUNCTION
  public.tnc_owner_update_deputy_alias(uuid, text),
  public.tnc_owner_prepare_delete_deputy(uuid)
TO authenticated;