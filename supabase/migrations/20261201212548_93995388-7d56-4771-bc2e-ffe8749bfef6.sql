ALTER TABLE tnc_private.admin_invitations
  ADD COLUMN IF NOT EXISTS invited_user_id uuid,
  ADD COLUMN IF NOT EXISTS revoked_at timestamptz,
  ADD COLUMN IF NOT EXISTS revoked_by uuid;

CREATE UNIQUE INDEX IF NOT EXISTS admin_invitations_active_alias_lower
  ON tnc_private.admin_invitations (lower(alias))
  WHERE revoked_at IS NULL;

CREATE UNIQUE INDEX IF NOT EXISTS admin_invitations_invited_user_id_uniq
  ON tnc_private.admin_invitations (invited_user_id)
  WHERE invited_user_id IS NOT NULL;

UPDATE tnc_private.admin_invitations i
SET invited_user_id = u.id
FROM auth.users u
WHERE lower(u.email) = i.email
  AND i.invited_user_id IS NULL
  AND i.revoked_at IS NULL;

INSERT INTO tnc_private.login_aliases (user_id, alias)
SELECT i.invited_user_id, i.alias
FROM tnc_private.admin_invitations i
WHERE i.invited_user_id IS NOT NULL
  AND i.revoked_at IS NULL
ON CONFLICT (user_id) DO NOTHING;

CREATE OR REPLACE FUNCTION tnc_private.activate_invitation()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  inv tnc_private.admin_invitations;
BEGIN
  IF NEW.email_confirmed_at IS NULL THEN
    RETURN NEW;
  END IF;

  SELECT * INTO inv
  FROM tnc_private.admin_invitations
  WHERE email = lower(NEW.email)
    AND invited_user_id = NEW.id
    AND activated_at IS NULL
    AND revoked_at IS NULL
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN NEW;
  END IF;

  INSERT INTO tnc_private.platform_admins (user_id, admin_role)
  VALUES (NEW.id, 'deputy')
  ON CONFLICT DO NOTHING;

  INSERT INTO tnc_private.login_aliases (user_id, alias)
  VALUES (NEW.id, inv.alias)
  ON CONFLICT (user_id) DO UPDATE SET alias = EXCLUDED.alias;

  UPDATE tnc_private.admin_invitations
  SET activated_user_id = NEW.id,
      activated_at = now()
  WHERE email = inv.email;

  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.tnc_handle_new_registration()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_company TEXT;
BEGIN
  IF EXISTS (SELECT 1 FROM tnc_private.platform_admins WHERE user_id = NEW.id)
     OR EXISTS (
       SELECT 1 FROM tnc_private.admin_invitations
       WHERE invited_user_id = NEW.id
          OR activated_user_id = NEW.id
          OR (NEW.email IS NOT NULL AND email = lower(NEW.email))
     ) THEN
    RETURN NEW;
  END IF;

  v_company := NULLIF(trim(COALESCE(NEW.raw_user_meta_data ->> 'tnc_registration_company', '')), '');
  IF v_company IS NOT NULL
     AND length(v_company) >= 2
     AND length(v_company) <= 120
     AND NEW.email IS NOT NULL THEN
    INSERT INTO public.registration_requests (user_id, company_name, email, status)
    VALUES (NEW.id, v_company, NEW.email, 'pending')
    ON CONFLICT (user_id) DO NOTHING;
  END IF;
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.tnc_submit_registration_request(p_company_name text)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_user_id UUID;
  v_email TEXT;
  v_company TEXT;
  v_existing_id UUID;
  v_new_id UUID;
BEGIN
  v_user_id := auth.uid();
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Anmeldung erforderlich';
  END IF;

  SELECT email INTO v_email FROM auth.users WHERE id = v_user_id;

  IF public.tnc_is_platform_admin()
     OR EXISTS (
       SELECT 1 FROM tnc_private.admin_invitations
       WHERE invited_user_id = v_user_id
          OR activated_user_id = v_user_id
          OR (v_email IS NOT NULL AND email = lower(v_email))
     ) THEN
    RAISE EXCEPTION 'Administratorkonten können keinen Registrierungsantrag stellen';
  END IF;

  IF EXISTS (SELECT 1 FROM public.company_members WHERE user_id = v_user_id) THEN
    RAISE EXCEPTION 'Konto ist bereits einem Unternehmen zugeordnet';
  END IF;

  SELECT id INTO v_existing_id
  FROM public.registration_requests
  WHERE user_id = v_user_id;

  IF v_existing_id IS NOT NULL THEN
    RETURN v_existing_id;
  END IF;

  v_company := trim(COALESCE(p_company_name, ''));
  IF length(v_company) < 2 OR length(v_company) > 120 THEN
    RAISE EXCEPTION 'Ungültiger Unternehmensname';
  END IF;

  IF v_email IS NULL THEN
    RAISE EXCEPTION 'E-Mail-Adresse fehlt';
  END IF;

  INSERT INTO public.registration_requests (user_id, company_name, email, status)
  VALUES (v_user_id, v_company, v_email, 'pending')
  RETURNING id INTO v_new_id;

  RETURN v_new_id;
END;
$$;

CREATE OR REPLACE FUNCTION public.tnc_set_own_login_alias(p_alias text)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_alias text := trim(coalesce(p_alias, ''));
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501';
  END IF;
  IF v_alias !~ '^[A-Za-z0-9._-]{3,30}$' THEN
    RAISE EXCEPTION 'invalid alias';
  END IF;
  IF EXISTS (
    SELECT 1
    FROM tnc_private.admin_invitations i
    WHERE i.revoked_at IS NULL
      AND lower(i.alias) = lower(v_alias)
      AND coalesce(i.activated_user_id, i.invited_user_id) IS DISTINCT FROM auth.uid()
  ) THEN
    RAISE EXCEPTION 'alias unavailable';
  END IF;

  INSERT INTO tnc_private.login_aliases (user_id, alias)
  VALUES (auth.uid(), v_alias)
  ON CONFLICT (user_id) DO UPDATE SET alias = EXCLUDED.alias;

  UPDATE tnc_private.admin_invitations
  SET alias = v_alias
  WHERE revoked_at IS NULL
    AND (invited_user_id = auth.uid() OR activated_user_id = auth.uid());
EXCEPTION WHEN unique_violation THEN
  RAISE EXCEPTION 'alias unavailable';
END;
$$;

DROP FUNCTION IF EXISTS public.tnc_owner_list_deputies();
CREATE FUNCTION public.tnc_owner_list_deputies()
RETURNS TABLE(
  user_id uuid,
  alias text,
  email text,
  status text,
  created_at timestamptz,
  activated_at timestamptz
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM tnc_private.platform_admins p
    WHERE p.user_id = auth.uid() AND p.admin_role = 'owner'
  ) THEN
    RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501';
  END IF;

  RETURN QUERY
  SELECT
    p.user_id,
    coalesce(a.alias, i.alias) AS alias,
    coalesce(u.email, i.email) AS email,
    'active'::text AS status,
    coalesce(i.created_at, p.created_at) AS created_at,
    coalesce(i.activated_at, p.created_at) AS activated_at
  FROM tnc_private.platform_admins p
  LEFT JOIN tnc_private.login_aliases a ON a.user_id = p.user_id
  LEFT JOIN auth.users u ON u.id = p.user_id
  LEFT JOIN tnc_private.admin_invitations i
    ON i.activated_user_id = p.user_id OR i.invited_user_id = p.user_id
  WHERE p.admin_role = 'deputy'

  UNION ALL

  SELECT
    i.invited_user_id AS user_id,
    coalesce(a.alias, i.alias) AS alias,
    i.email,
    'pending'::text AS status,
    i.created_at,
    NULL::timestamptz AS activated_at
  FROM tnc_private.admin_invitations i
  LEFT JOIN tnc_private.login_aliases a ON a.user_id = i.invited_user_id
  WHERE i.revoked_at IS NULL
    AND i.activated_at IS NULL
    AND i.invited_user_id IS NOT NULL
    AND NOT EXISTS (
      SELECT 1 FROM tnc_private.platform_admins p WHERE p.user_id = i.invited_user_id
    )

  UNION ALL

  SELECT
    coalesce(i.activated_user_id, i.invited_user_id) AS user_id,
    i.alias,
    i.email,
    'revoked'::text AS status,
    i.created_at,
    i.activated_at
  FROM tnc_private.admin_invitations i
  JOIN auth.users u ON u.id = coalesce(i.activated_user_id, i.invited_user_id)
  WHERE i.revoked_at IS NOT NULL
    AND NOT EXISTS (
      SELECT 1 FROM tnc_private.platform_admins p WHERE p.user_id = u.id
    )

  ORDER BY status ASC, created_at DESC;
END;
$$;

CREATE OR REPLACE FUNCTION public.tnc_owner_revoke_deputy(p_user_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_has_target boolean;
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

  SELECT (
    EXISTS (SELECT 1 FROM tnc_private.platform_admins WHERE user_id = p_user_id AND admin_role = 'deputy')
    OR EXISTS (
      SELECT 1 FROM tnc_private.admin_invitations
      WHERE (invited_user_id = p_user_id OR activated_user_id = p_user_id)
        AND revoked_at IS NULL
    )
  ) INTO v_has_target;

  IF NOT v_has_target THEN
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
END;
$$;

CREATE OR REPLACE FUNCTION public.tnc_owner_update_deputy_alias(p_user_id uuid, p_alias text)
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

CREATE OR REPLACE FUNCTION public.tnc_owner_prepare_delete_deputy(p_user_id uuid)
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
  public.tnc_owner_list_deputies(),
  public.tnc_owner_revoke_deputy(uuid),
  public.tnc_owner_update_deputy_alias(uuid, text),
  public.tnc_owner_prepare_delete_deputy(uuid),
  public.tnc_set_own_login_alias(text)
FROM PUBLIC;

GRANT EXECUTE ON FUNCTION
  public.tnc_owner_list_deputies(),
  public.tnc_owner_revoke_deputy(uuid),
  public.tnc_owner_update_deputy_alias(uuid, text),
  public.tnc_owner_prepare_delete_deputy(uuid),
  public.tnc_set_own_login_alias(text)
TO authenticated;