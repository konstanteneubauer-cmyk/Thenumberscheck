CREATE OR REPLACE FUNCTION public.tnc_admin_company_workspace(p_company_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
DECLARE v_company jsonb; v_branches jsonb; v_readings jsonb; v_setup jsonb; v_materials jsonb; v_reading_total bigint;
BEGIN
  IF auth.uid() IS NULL OR NOT public.tnc_is_platform_admin() THEN RAISE EXCEPTION 'Keine Berechtigung'; END IF;
  SELECT jsonb_build_object('id', c.id, 'name', c.name) INTO v_company FROM public.companies c WHERE c.id = p_company_id;
  IF v_company IS NULL THEN RAISE EXCEPTION 'Unternehmen nicht gefunden'; END IF;
  SELECT coalesce(jsonb_agg(to_jsonb(b) ORDER BY b.name, b.id), '[]'::jsonb) INTO v_branches FROM public.branches b WHERE b.company_id = p_company_id;
  SELECT coalesce(jsonb_agg(to_jsonb(r) ORDER BY r.recorded_at DESC, r.id), '[]'::jsonb) INTO v_readings FROM (SELECT r.id, r.branch_id, r.reading_type, r.value, r.unit, r.recorded_at, r.note FROM public.readings r JOIN public.branches b ON b.id = r.branch_id WHERE b.company_id = p_company_id ORDER BY r.recorded_at DESC, r.id LIMIT 100) r;
  SELECT count(*) INTO v_reading_total FROM public.readings r JOIN public.branches b ON b.id = r.branch_id WHERE b.company_id = p_company_id;
  SELECT to_jsonb(s) INTO v_setup FROM public.company_setup s WHERE s.company_id = p_company_id;
  SELECT coalesce(jsonb_agg(jsonb_build_object('id', m.id, 'company_id', m.company_id, 'name', m.name, 'unit', m.unit, 'active', m.active) ORDER BY m.created_at, m.id), '[]'::jsonb) INTO v_materials FROM public.materials m WHERE m.company_id = p_company_id;
  RETURN jsonb_build_object('company', v_company, 'branches', v_branches, 'readings', v_readings, 'reading_total', v_reading_total, 'setup', v_setup, 'materials', v_materials);
END;
$$;