-- Server-side assignment of an optional registration login alias after e-mail confirmation
-- plus an authenticated RPC to read only the caller's own alias state.

CREATE OR REPLACE FUNCTION tnc_private.apply_verified_registration_alias()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_alias text;
BEGIN
  IF NEW.email_confirmed_at IS NULL THEN
    RETURN NEW;
  END IF;

  IF TG_OP = 'UPDATE' AND OLD.email_confirmed_at IS NOT NULL THEN
    RETURN NEW;
  END IF;

  IF EXISTS (
    SELECT 1
    FROM tnc_private.admin_invitations i
    WHERE i.invited_user_id = NEW.id
       OR i.activated_user_id = NEW.id
  ) THEN
    RETURN NEW;
  END IF;

  IF EXISTS (
    SELECT 1
    FROM tnc_private.login_aliases a
    WHERE a.user_id = NEW.id
  ) THEN
    RETURN NEW;
  END IF;

  v_alias := NULLIF(trim(COALESCE(NEW.raw_user_meta_data ->> 'tnc_registration_alias', '')), '');
  IF v_alias IS NULL OR v_alias !~ '^[A-Za-z0-9._-]{3,30}$' THEN
    RETURN NEW;
  END IF;

  IF EXISTS (
    SELECT 1
    FROM tnc_private.admin_invitations i
    WHERE i.revoked_at IS NULL
      AND lower(i.alias) = lower(v_alias)
      AND coalesce(i.activated_user_id, i.invited_user_id) IS DISTINCT FROM NEW.id
  ) THEN
    RETURN NEW;
  END IF;

  BEGIN
    INSERT INTO tnc_private.login_aliases (user_id, alias)
    VALUES (NEW.id, v_alias)
    ON CONFLICT DO NOTHING;
  EXCEPTION WHEN unique_violation THEN
    -- Keep e-mail verification and e-mail login working on case-insensitive collision.
    NULL;
  END;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS tnc_apply_verified_registration_alias ON auth.users;
CREATE TRIGGER tnc_apply_verified_registration_alias
AFTER INSERT OR UPDATE OF email_confirmed_at ON auth.users
FOR EACH ROW
EXECUTE FUNCTION tnc_private.apply_verified_registration_alias();

CREATE OR REPLACE FUNCTION public.tnc_get_own_login_alias()
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_alias text;
  v_requested text;
  v_raw text;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501';
  END IF;

  SELECT a.alias INTO v_alias
  FROM tnc_private.login_aliases a
  WHERE a.user_id = auth.uid();

  IF v_alias IS NULL THEN
    SELECT NULLIF(trim(COALESCE(u.raw_user_meta_data ->> 'tnc_registration_alias', '')), '')
    INTO v_raw
    FROM auth.users u
    WHERE u.id = auth.uid()
      AND u.email_confirmed_at IS NOT NULL;

    IF v_raw IS NOT NULL AND v_raw ~ '^[A-Za-z0-9._-]{3,30}$' THEN
      v_requested := v_raw;
    END IF;
  END IF;

  RETURN jsonb_build_object(
    'alias', v_alias,
    'requested_alias', v_requested
  );
END;
$$;

REVOKE ALL ON FUNCTION public.tnc_get_own_login_alias() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.tnc_get_own_login_alias() TO authenticated;