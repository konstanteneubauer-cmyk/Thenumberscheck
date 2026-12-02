ALTER FUNCTION public.tnc_team_workspace() SET SCHEMA tnc_private;
ALTER FUNCTION public.tnc_team_prepare_create(uuid, text) SET SCHEMA tnc_private;
ALTER FUNCTION public.tnc_team_finalize_create(uuid, uuid, text) SET SCHEMA tnc_private;
ALTER FUNCTION public.tnc_team_prepare_password_reset(uuid) SET SCHEMA tnc_private;
ALTER FUNCTION public.tnc_team_revoke_reader(uuid) SET SCHEMA tnc_private;
ALTER FUNCTION public.tnc_reader_workspace() SET SCHEMA tnc_private;
ALTER FUNCTION public.tnc_reader_complete_password_change() SET SCHEMA tnc_private;

CREATE FUNCTION public.tnc_team_workspace()
RETURNS jsonb LANGUAGE plpgsql SET search_path = ''
AS $$ BEGIN RETURN tnc_private.tnc_team_workspace(); END; $$;

CREATE FUNCTION public.tnc_team_prepare_create(p_branch_id uuid, p_alias text)
RETURNS uuid LANGUAGE plpgsql SET search_path = ''
AS $$ BEGIN RETURN tnc_private.tnc_team_prepare_create(p_branch_id, p_alias); END; $$;

CREATE FUNCTION public.tnc_team_finalize_create(p_user_id uuid, p_branch_id uuid, p_alias text)
RETURNS void LANGUAGE plpgsql SET search_path = ''
AS $$ BEGIN PERFORM tnc_private.tnc_team_finalize_create(p_user_id, p_branch_id, p_alias); END; $$;

CREATE FUNCTION public.tnc_team_prepare_password_reset(p_user_id uuid)
RETURNS void LANGUAGE plpgsql SET search_path = ''
AS $$ BEGIN PERFORM tnc_private.tnc_team_prepare_password_reset(p_user_id); END; $$;

CREATE FUNCTION public.tnc_team_revoke_reader(p_user_id uuid)
RETURNS void LANGUAGE plpgsql SET search_path = ''
AS $$ BEGIN PERFORM tnc_private.tnc_team_revoke_reader(p_user_id); END; $$;

CREATE FUNCTION public.tnc_reader_workspace()
RETURNS jsonb LANGUAGE plpgsql SET search_path = ''
AS $$ BEGIN RETURN tnc_private.tnc_reader_workspace(); END; $$;

CREATE FUNCTION public.tnc_reader_complete_password_change()
RETURNS void LANGUAGE plpgsql SET search_path = ''
AS $$ BEGIN PERFORM tnc_private.tnc_reader_complete_password_change(); END; $$;

REVOKE ALL ON FUNCTION
  public.tnc_team_workspace(),
  public.tnc_team_prepare_create(uuid, text),
  public.tnc_team_finalize_create(uuid, uuid, text),
  public.tnc_team_prepare_password_reset(uuid),
  public.tnc_team_revoke_reader(uuid),
  public.tnc_reader_workspace(),
  public.tnc_reader_complete_password_change()
FROM PUBLIC, anon;

GRANT EXECUTE ON FUNCTION
  public.tnc_team_workspace(),
  public.tnc_team_prepare_create(uuid, text),
  public.tnc_team_finalize_create(uuid, uuid, text),
  public.tnc_team_prepare_password_reset(uuid),
  public.tnc_team_revoke_reader(uuid),
  public.tnc_reader_workspace(),
  public.tnc_reader_complete_password_change()
TO authenticated, service_role;

GRANT USAGE ON SCHEMA tnc_private TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION
  tnc_private.tnc_team_workspace(),
  tnc_private.tnc_team_prepare_create(uuid, text),
  tnc_private.tnc_team_finalize_create(uuid, uuid, text),
  tnc_private.tnc_team_prepare_password_reset(uuid),
  tnc_private.tnc_team_revoke_reader(uuid),
  tnc_private.tnc_reader_workspace(),
  tnc_private.tnc_reader_complete_password_change()
TO authenticated, service_role;
REVOKE ALL ON FUNCTION
  tnc_private.tnc_team_workspace(),
  tnc_private.tnc_team_prepare_create(uuid, text),
  tnc_private.tnc_team_finalize_create(uuid, uuid, text),
  tnc_private.tnc_team_prepare_password_reset(uuid),
  tnc_private.tnc_team_revoke_reader(uuid),
  tnc_private.tnc_reader_workspace(),
  tnc_private.tnc_reader_complete_password_change()
FROM PUBLIC, anon;