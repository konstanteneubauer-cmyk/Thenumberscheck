CREATE OR REPLACE FUNCTION public.tnc_list_registration_requests()
RETURNS TABLE (
  id uuid,
  user_id uuid,
  company_name text,
  email text,
  status text,
  company_id uuid,
  created_at timestamp with time zone,
  reviewed_at timestamp with time zone
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF NOT public.tnc_is_platform_admin() THEN
    RAISE EXCEPTION 'Keine Berechtigung';
  END IF;

  RETURN QUERY
  SELECT
    r.id,
    r.user_id,
    r.company_name,
    r.email,
    r.status,
    r.company_id,
    r.created_at,
    r.reviewed_at
  FROM public.registration_requests r
  ORDER BY r.created_at DESC;
END;
$$;

REVOKE ALL ON FUNCTION public.tnc_list_registration_requests() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.tnc_list_registration_requests() TO authenticated;

CREATE OR REPLACE FUNCTION public.tnc_count_pending_registration_requests()
RETURNS bigint
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_count bigint;
BEGIN
  IF NOT public.tnc_is_platform_admin() THEN
    RAISE EXCEPTION 'Keine Berechtigung';
  END IF;

  SELECT count(*) INTO v_count
  FROM public.registration_requests
  WHERE status = 'pending';

  RETURN v_count;
END;
$$;

REVOKE ALL ON FUNCTION public.tnc_count_pending_registration_requests() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.tnc_count_pending_registration_requests() TO authenticated;