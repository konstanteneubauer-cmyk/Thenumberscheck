ALTER TABLE public.branch_members
  ADD COLUMN IF NOT EXISTS password_reset_generation uuid;

CREATE TABLE IF NOT EXISTS tnc_private.reader_password_resets (
  user_id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  generation uuid NOT NULL UNIQUE,
  reset_at timestamptz NOT NULL,
  previous_password_hash text NOT NULL
);
ALTER TABLE tnc_private.reader_password_resets ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE tnc_private.reader_password_resets FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE tnc_private.reader_password_resets TO service_role;
DROP POLICY IF EXISTS reader_password_resets_no_client_access ON tnc_private.reader_password_resets;
CREATE POLICY reader_password_resets_no_client_access ON tnc_private.reader_password_resets
  FOR ALL TO authenticated USING (false) WITH CHECK (false);

DROP FUNCTION IF EXISTS public.tnc_reader_complete_password_change();
DROP FUNCTION IF EXISTS tnc_private.tnc_reader_complete_password_change();

CREATE FUNCTION tnc_private.tnc_reader_complete_password_change(p_user_id uuid, p_session_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_generation uuid;
  v_reset_at timestamptz;
  v_previous_hash text;
  v_current_hash text;
  v_updated integer;
BEGIN
  IF p_user_id IS NULL OR p_session_id IS NULL THEN
    RAISE EXCEPTION 'password change not required';
  END IF;

  SELECT r.generation, r.reset_at, r.previous_password_hash
  INTO v_generation, v_reset_at, v_previous_hash
  FROM tnc_private.reader_password_resets r
  WHERE r.user_id = p_user_id
  FOR UPDATE;

  IF v_generation IS NULL THEN
    IF EXISTS (
      SELECT 1 FROM public.branch_members bm
      WHERE bm.user_id = p_user_id AND bm.active = true AND bm.must_change_password = false
    ) THEN
      RETURN;
    END IF;
    RAISE EXCEPTION 'password change not required';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM public.branch_members bm
    WHERE bm.user_id = p_user_id AND bm.active = true
      AND bm.must_change_password = true
      AND bm.password_reset_generation = v_generation
  ) THEN
    IF NOT EXISTS (SELECT 1 FROM public.branch_members bm WHERE bm.user_id = p_user_id AND bm.active = true) THEN
      RAISE EXCEPTION 'reader access revoked' USING ERRCODE = '42501';
    END IF;
    RAISE EXCEPTION 'password reset generation invalid';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM auth.sessions s
    WHERE s.id = p_session_id AND s.user_id = p_user_id AND s.created_at >= v_reset_at
  ) THEN
    RAISE EXCEPTION 'newer login required';
  END IF;

  SELECT u.encrypted_password INTO v_current_hash
  FROM auth.users u
  WHERE u.id = p_user_id;

  IF v_current_hash IS NULL OR v_current_hash = '' OR v_current_hash = v_previous_hash THEN
    RAISE EXCEPTION 'password change not proven';
  END IF;

  UPDATE public.branch_members bm
  SET must_change_password = false,
      password_changed_at = now()
  WHERE bm.user_id = p_user_id
    AND bm.active = true
    AND bm.must_change_password = true
    AND bm.password_reset_generation = v_generation;
  GET DIAGNOSTICS v_updated = ROW_COUNT;
  IF v_updated = 0 THEN
    RAISE EXCEPTION 'password reset generation invalid';
  END IF;

  DELETE FROM tnc_private.reader_password_resets r
  WHERE r.user_id = p_user_id AND r.generation = v_generation;
END;
$$;

CREATE FUNCTION public.tnc_reader_complete_password_change(p_user_id uuid, p_session_id uuid)
RETURNS void
LANGUAGE plpgsql
SET search_path = ''
AS $$ BEGIN PERFORM tnc_private.tnc_reader_complete_password_change(p_user_id, p_session_id); END; $$;

REVOKE ALL ON FUNCTION public.tnc_reader_complete_password_change(uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.tnc_reader_complete_password_change(uuid, uuid) TO service_role;
REVOKE ALL ON FUNCTION tnc_private.tnc_reader_complete_password_change(uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION tnc_private.tnc_reader_complete_password_change(uuid, uuid) TO service_role;

CREATE OR REPLACE FUNCTION tnc_private.tnc_team_prepare_password_reset(p_user_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_company_id uuid;
  v_generation uuid := gen_random_uuid();
  v_reset_at timestamptz := now();
  v_previous_hash text;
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

  SELECT u.encrypted_password INTO v_previous_hash FROM auth.users u WHERE u.id = p_user_id;
  IF v_previous_hash IS NULL OR v_previous_hash = '' THEN
    RAISE EXCEPTION 'reader not found';
  END IF;

  UPDATE public.branch_members bm
  SET must_change_password = true,
      password_changed_at = NULL,
      password_reset_generation = v_generation
  FROM public.branches b
  WHERE b.id = bm.branch_id AND b.company_id = v_company_id
    AND bm.user_id = p_user_id AND bm.active = true;

  INSERT INTO tnc_private.reader_password_resets (user_id, generation, reset_at, previous_password_hash)
  VALUES (p_user_id, v_generation, v_reset_at, v_previous_hash)
  ON CONFLICT (user_id) DO UPDATE
  SET generation = EXCLUDED.generation,
      reset_at = EXCLUDED.reset_at,
      previous_password_hash = EXCLUDED.previous_password_hash;
END;
$$;

CREATE OR REPLACE FUNCTION tnc_private.tnc_team_finalize_create(p_leader_user_id uuid, p_user_id uuid, p_branch_id uuid, p_alias text)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_company_id uuid;
  v_alias text := trim(coalesce(p_alias, ''));
  v_generation uuid := gen_random_uuid();
  v_previous_hash text;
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
  SELECT u.encrypted_password INTO v_previous_hash
  FROM auth.users u
  WHERE u.id = p_user_id
    AND lower(u.email) LIKE '%@readers.tnc.invalid'
    AND u.raw_user_meta_data ->> 'tnc_reader_account' = 'true';
  IF v_previous_hash IS NULL OR v_previous_hash = '' THEN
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
  INSERT INTO public.branch_members (branch_id, user_id, active, must_change_password, created_by, password_reset_generation)
  VALUES (p_branch_id, p_user_id, true, true, p_leader_user_id, v_generation);
  INSERT INTO tnc_private.reader_password_resets (user_id, generation, reset_at, previous_password_hash)
  VALUES (p_user_id, v_generation, now(), v_previous_hash);
EXCEPTION WHEN unique_violation THEN
  RAISE EXCEPTION 'alias unavailable';
END;
$$;

WITH pending AS (
  SELECT DISTINCT bm.user_id
  FROM public.branch_members bm
  WHERE bm.active = true AND bm.must_change_password = true
    AND NOT EXISTS (SELECT 1 FROM tnc_private.reader_password_resets r WHERE r.user_id = bm.user_id)
), prepared AS (
  SELECT p.user_id, gen_random_uuid() AS generation, now() AS reset_at, u.encrypted_password
  FROM pending p JOIN auth.users u ON u.id = p.user_id
), updated AS (
  UPDATE public.branch_members bm
  SET password_reset_generation = p.generation
  FROM prepared p
  WHERE bm.user_id = p.user_id AND bm.active = true AND bm.must_change_password = true
  RETURNING p.user_id, p.generation, p.reset_at, p.encrypted_password
)
INSERT INTO tnc_private.reader_password_resets (user_id, generation, reset_at, previous_password_hash)
SELECT user_id, generation, reset_at, encrypted_password FROM updated
WHERE encrypted_password IS NOT NULL AND encrypted_password <> '';

DROP POLICY IF EXISTS companies_read_own ON public.companies;
CREATE POLICY companies_read_own ON public.companies
FOR SELECT TO authenticated
USING (
  EXISTS (
    SELECT 1 FROM public.company_members cm
    WHERE cm.company_id = companies.id AND cm.user_id = (SELECT auth.uid())
      AND (cm.role = 'leitung' OR (cm.role = 'filialleiter' AND EXISTS (
        SELECT 1 FROM public.branch_members bm JOIN public.branches b ON b.id = bm.branch_id
        WHERE bm.user_id = (SELECT auth.uid()) AND bm.active = true AND bm.must_change_password = false
          AND b.company_id = companies.id
      )))
  )
);

REVOKE ALL ON FUNCTION tnc_private.tnc_team_prepare_password_reset(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION tnc_private.tnc_team_prepare_password_reset(uuid) TO authenticated, service_role;
REVOKE ALL ON FUNCTION tnc_private.tnc_team_finalize_create(uuid, uuid, uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION tnc_private.tnc_team_finalize_create(uuid, uuid, uuid, text) TO service_role;