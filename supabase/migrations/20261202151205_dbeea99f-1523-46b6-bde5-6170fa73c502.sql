CREATE FUNCTION tnc_private.tnc_reader_assert_password_change_session(p_user_id uuid, p_session_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_generation uuid;
  v_reset_at timestamptz;
BEGIN
  IF p_user_id IS NULL OR p_session_id IS NULL THEN
    RAISE EXCEPTION 'newer login required';
  END IF;

  SELECT r.generation, r.reset_at INTO v_generation, v_reset_at
  FROM tnc_private.reader_password_resets r
  WHERE r.user_id = p_user_id;

  IF v_generation IS NULL THEN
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
END;
$$;

CREATE FUNCTION public.tnc_reader_assert_password_change_session(p_user_id uuid, p_session_id uuid)
RETURNS void
LANGUAGE plpgsql
SET search_path = ''
AS $$ BEGIN PERFORM tnc_private.tnc_reader_assert_password_change_session(p_user_id, p_session_id); END; $$;

REVOKE ALL ON FUNCTION public.tnc_reader_assert_password_change_session(uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.tnc_reader_assert_password_change_session(uuid, uuid) TO service_role;
REVOKE ALL ON FUNCTION tnc_private.tnc_reader_assert_password_change_session(uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION tnc_private.tnc_reader_assert_password_change_session(uuid, uuid) TO service_role;

CREATE OR REPLACE FUNCTION tnc_private.tnc_reader_complete_password_change(p_user_id uuid, p_session_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_generation uuid;
  v_previous_hash text;
  v_current_hash text;
  v_updated integer;
BEGIN
  PERFORM tnc_private.tnc_reader_assert_password_change_session(p_user_id, p_session_id);

  SELECT r.generation, r.previous_password_hash
  INTO v_generation, v_previous_hash
  FROM tnc_private.reader_password_resets r
  WHERE r.user_id = p_user_id
  FOR UPDATE;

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

REVOKE ALL ON FUNCTION public.tnc_reader_complete_password_change(uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.tnc_reader_complete_password_change(uuid, uuid) TO service_role;
REVOKE ALL ON FUNCTION tnc_private.tnc_reader_complete_password_change(uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION tnc_private.tnc_reader_complete_password_change(uuid, uuid) TO service_role;