ALTER FUNCTION public.tnc_manage_reading(uuid, uuid, numeric, timestamptz, text, boolean, numeric, timestamptz, text) SET SCHEMA tnc_private;
REVOKE ALL ON FUNCTION tnc_private.tnc_manage_reading(uuid, uuid, numeric, timestamptz, text, boolean, numeric, timestamptz, text) FROM public, anon;
GRANT EXECUTE ON FUNCTION tnc_private.tnc_manage_reading(uuid, uuid, numeric, timestamptz, text, boolean, numeric, timestamptz, text) TO authenticated, service_role;

CREATE FUNCTION public.tnc_manage_reading(
  p_id uuid, p_branch uuid, p_old_value numeric, p_old_recorded_at timestamptz, p_old_note text,
  p_delete boolean, p_value numeric, p_recorded_at timestamptz, p_note text)
RETURNS boolean LANGUAGE plpgsql SECURITY INVOKER SET search_path TO ''
AS $$ BEGIN RETURN tnc_private.tnc_manage_reading(p_id, p_branch, p_old_value, p_old_recorded_at, p_old_note, p_delete, p_value, p_recorded_at, p_note); END; $$;

REVOKE ALL ON FUNCTION public.tnc_manage_reading(uuid, uuid, numeric, timestamptz, text, boolean, numeric, timestamptz, text) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.tnc_manage_reading(uuid, uuid, numeric, timestamptz, text, boolean, numeric, timestamptz, text) TO authenticated, service_role;