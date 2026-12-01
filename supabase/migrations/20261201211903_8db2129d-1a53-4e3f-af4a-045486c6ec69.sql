ALTER TABLE tnc_private.platform_admins ADD COLUMN IF NOT EXISTS admin_role text NOT NULL DEFAULT 'owner';
ALTER TABLE tnc_private.platform_admins ALTER COLUMN admin_role SET DEFAULT 'deputy';
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='platform_admins_role_chk') THEN
    ALTER TABLE tnc_private.platform_admins ADD CONSTRAINT platform_admins_role_chk CHECK (admin_role IN ('owner','deputy'));
  END IF;
END $$;
CREATE UNIQUE INDEX IF NOT EXISTS platform_admins_single_owner ON tnc_private.platform_admins ((admin_role)) WHERE admin_role='owner';

CREATE OR REPLACE FUNCTION tnc_private.protect_owner() RETURNS trigger LANGUAGE plpgsql SET search_path='' AS $$
BEGIN
  IF TG_OP='INSERT' THEN
    IF NEW.admin_role='owner' THEN RAISE EXCEPTION 'owner is fixed'; END IF;
    RETURN NEW;
  END IF;
  IF OLD.admin_role='owner' THEN RAISE EXCEPTION 'owner is protected'; END IF;
  IF TG_OP='UPDATE' THEN
    IF NEW.admin_role='owner' OR NEW.user_id<>OLD.user_id THEN RAISE EXCEPTION 'not allowed'; END IF;
    RETURN NEW;
  END IF;
  RETURN OLD;
END $$;
DROP TRIGGER IF EXISTS protect_owner ON tnc_private.platform_admins;
CREATE TRIGGER protect_owner BEFORE INSERT OR UPDATE OR DELETE ON tnc_private.platform_admins FOR EACH ROW EXECUTE FUNCTION tnc_private.protect_owner();

CREATE TABLE IF NOT EXISTS tnc_private.login_aliases (
  user_id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  alias text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS login_aliases_lower ON tnc_private.login_aliases (lower(alias));

CREATE TABLE IF NOT EXISTS tnc_private.admin_invitations (
  email text PRIMARY KEY,
  alias text NOT NULL,
  admin_role text NOT NULL DEFAULT 'deputy' CHECK (admin_role='deputy'),
  activated_user_id uuid,
  activated_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS tnc_private.alias_login_attempts (
  alias_key text PRIMARY KEY,
  failures int NOT NULL DEFAULT 0,
  window_start timestamptz NOT NULL DEFAULT now()
);

REVOKE ALL ON tnc_private.login_aliases, tnc_private.admin_invitations, tnc_private.alias_login_attempts FROM PUBLIC, anon, authenticated;

INSERT INTO tnc_private.admin_invitations(email, alias) VALUES ('ls-halle@gmx.de','DIOT') ON CONFLICT (email) DO NOTHING;

CREATE OR REPLACE FUNCTION tnc_private.activate_invitation() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE inv tnc_private.admin_invitations;
BEGIN
  IF NEW.email_confirmed_at IS NULL THEN RETURN NEW; END IF;
  SELECT * INTO inv FROM tnc_private.admin_invitations WHERE email=lower(NEW.email) AND activated_at IS NULL FOR UPDATE;
  IF NOT FOUND THEN RETURN NEW; END IF;
  INSERT INTO tnc_private.platform_admins(user_id, admin_role) VALUES (NEW.id, 'deputy') ON CONFLICT DO NOTHING;
  INSERT INTO tnc_private.login_aliases(user_id, alias) VALUES (NEW.id, inv.alias) ON CONFLICT DO NOTHING;
  UPDATE tnc_private.admin_invitations SET activated_user_id=NEW.id, activated_at=now() WHERE email=inv.email;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS tnc_activate_admin_invitation ON auth.users;
CREATE TRIGGER tnc_activate_admin_invitation AFTER INSERT OR UPDATE OF email_confirmed_at ON auth.users FOR EACH ROW EXECUTE FUNCTION tnc_private.activate_invitation();

CREATE OR REPLACE FUNCTION public.tnc_admin_role() RETURNS text LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
  SELECT admin_role FROM tnc_private.platform_admins WHERE user_id=(SELECT auth.uid());
$$;

CREATE OR REPLACE FUNCTION public.tnc_owner_list_deputies() RETURNS TABLE(user_id uuid, alias text, created_at timestamptz) LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM tnc_private.platform_admins p WHERE p.user_id=auth.uid() AND p.admin_role='owner') THEN RAISE EXCEPTION 'forbidden' USING ERRCODE='42501'; END IF;
  RETURN QUERY SELECT p.user_id, a.alias, p.created_at FROM tnc_private.platform_admins p LEFT JOIN tnc_private.login_aliases a ON a.user_id=p.user_id WHERE p.admin_role='deputy';
END $$;

CREATE OR REPLACE FUNCTION public.tnc_owner_revoke_deputy(p_user_id uuid) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM tnc_private.platform_admins p WHERE p.user_id=auth.uid() AND p.admin_role='owner') THEN RAISE EXCEPTION 'forbidden' USING ERRCODE='42501'; END IF;
  DELETE FROM tnc_private.platform_admins WHERE user_id=p_user_id AND admin_role='deputy';
END $$;

CREATE OR REPLACE FUNCTION public.tnc_set_own_login_alias(p_alias text) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'forbidden' USING ERRCODE='42501'; END IF;
  IF p_alias !~ '^[A-Za-z0-9._-]{3,30}$' THEN RAISE EXCEPTION 'invalid alias'; END IF;
  INSERT INTO tnc_private.login_aliases(user_id, alias) VALUES (auth.uid(), p_alias)
    ON CONFLICT (user_id) DO UPDATE SET alias=EXCLUDED.alias;
EXCEPTION WHEN unique_violation THEN RAISE EXCEPTION 'alias unavailable';
END $$;

-- Resolves an alias to its e-mail only when the password is correct; uniform NULL otherwise.
CREATE OR REPLACE FUNCTION public.tnc_resolve_login_alias(p_alias text, p_password text) RETURNS text LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path='' AS $$
DECLARE k text := lower(trim(coalesce(p_alias,''))); att tnc_private.alias_login_attempts; v_email text; v_hash text;
BEGIN
  IF k='' OR length(k)>30 OR coalesce(p_password,'')='' THEN RETURN NULL; END IF;
  INSERT INTO tnc_private.alias_login_attempts(alias_key) VALUES (k) ON CONFLICT DO NOTHING;
  SELECT * INTO att FROM tnc_private.alias_login_attempts WHERE alias_key=k FOR UPDATE;
  IF att.window_start < now()-interval '15 minutes' THEN
    UPDATE tnc_private.alias_login_attempts SET failures=0, window_start=now() WHERE alias_key=k; att.failures := 0;
  END IF;
  IF att.failures >= 5 THEN RETURN NULL; END IF;
  SELECT u.email, u.encrypted_password INTO v_email, v_hash FROM tnc_private.login_aliases a JOIN auth.users u ON u.id=a.user_id WHERE lower(a.alias)=k;
  IF v_hash IS NOT NULL AND v_hash<>'' AND extensions.crypt(p_password, v_hash)=v_hash THEN
    UPDATE tnc_private.alias_login_attempts SET failures=0 WHERE alias_key=k;
    RETURN v_email;
  END IF;
  UPDATE tnc_private.alias_login_attempts SET failures=failures+1 WHERE alias_key=k;
  RETURN NULL;
END $$;

REVOKE ALL ON FUNCTION public.tnc_admin_role(), public.tnc_owner_list_deputies(), public.tnc_owner_revoke_deputy(uuid), public.tnc_set_own_login_alias(text), public.tnc_resolve_login_alias(text,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.tnc_admin_role(), public.tnc_owner_list_deputies(), public.tnc_owner_revoke_deputy(uuid), public.tnc_set_own_login_alias(text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.tnc_resolve_login_alias(text,text) TO anon, authenticated;