CREATE OR REPLACE FUNCTION tnc_private.tnc_admin_correct_branch_checked(
  p_company_id uuid,
  p_branch_id uuid,
  p_city text,
  p_area_sqm numeric,
  p_expected_name text,
  p_expected_city text,
  p_expected_area_sqm numeric
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  v_name text;
  v_city text;
  v_area numeric;
BEGIN
  IF auth.uid() IS NULL OR public.tnc_is_platform_admin() IS NOT TRUE THEN
    RAISE EXCEPTION 'Keine Berechtigung';
  END IF;

  SELECT b.name, b.city, b.area_sqm INTO v_name, v_city, v_area
  FROM public.branches b
  WHERE b.id = p_branch_id AND b.company_id = p_company_id
  FOR UPDATE;

  IF NOT FOUND
     OR v_name IS DISTINCT FROM p_expected_name
     OR v_city IS DISTINCT FROM p_expected_city
     OR v_area IS DISTINCT FROM p_expected_area_sqm THEN
    RAISE EXCEPTION 'Standort wurde zwischenzeitlich geändert' USING ERRCODE = '40001';
  END IF;

  PERFORM tnc_private.tnc_admin_correct_branch(p_company_id, p_branch_id, p_city, p_area_sqm);
END;
$function$;

CREATE OR REPLACE FUNCTION public.tnc_admin_correct_branch_checked(
  p_company_id uuid,
  p_branch_id uuid,
  p_city text,
  p_area_sqm numeric,
  p_expected_name text,
  p_expected_city text,
  p_expected_area_sqm numeric
)
RETURNS void
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path TO ''
AS $function$
BEGIN
  PERFORM tnc_private.tnc_admin_correct_branch_checked(p_company_id, p_branch_id, p_city, p_area_sqm, p_expected_name, p_expected_city, p_expected_area_sqm);
END;
$function$;

REVOKE ALL ON FUNCTION tnc_private.tnc_admin_correct_branch_checked(uuid, uuid, text, numeric, text, text, numeric) FROM PUBLIC;
REVOKE ALL ON FUNCTION tnc_private.tnc_admin_correct_branch_checked(uuid, uuid, text, numeric, text, text, numeric) FROM anon;
GRANT EXECUTE ON FUNCTION tnc_private.tnc_admin_correct_branch_checked(uuid, uuid, text, numeric, text, text, numeric) TO authenticated;

REVOKE ALL ON FUNCTION public.tnc_admin_correct_branch_checked(uuid, uuid, text, numeric, text, text, numeric) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.tnc_admin_correct_branch_checked(uuid, uuid, text, numeric, text, text, numeric) FROM anon;
GRANT EXECUTE ON FUNCTION public.tnc_admin_correct_branch_checked(uuid, uuid, text, numeric, text, text, numeric) TO authenticated;