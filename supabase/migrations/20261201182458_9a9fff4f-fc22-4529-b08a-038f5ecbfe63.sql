CREATE TABLE public.admin_company_audit (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 actor_user_id uuid NOT NULL,
 company_id uuid NOT NULL REFERENCES public.companies(id),
 action text NOT NULL,
 target_id uuid NOT NULL,
 before_values jsonb NOT NULL,
 after_values jsonb NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now()
);
GRANT SELECT ON public.admin_company_audit TO authenticated;
GRANT ALL ON public.admin_company_audit TO service_role;
ALTER TABLE public.admin_company_audit ENABLE ROW LEVEL SECURITY;
CREATE POLICY admin_company_audit_read ON public.admin_company_audit FOR SELECT TO authenticated USING ((SELECT public.tnc_is_platform_admin()));

CREATE FUNCTION public.tnc_admin_list_companies()
RETURNS TABLE(id uuid, name text, branch_count bigint)
LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
 IF auth.uid() IS NULL OR NOT public.tnc_is_platform_admin() THEN RAISE EXCEPTION 'Keine Berechtigung'; END IF;
 RETURN QUERY SELECT c.id,c.name,count(b.id) FROM public.companies c LEFT JOIN public.branches b ON b.company_id=c.id GROUP BY c.id,c.name ORDER BY c.name,c.id;
END; $$;

CREATE FUNCTION public.tnc_admin_company_workspace(p_company_id uuid)
RETURNS jsonb LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE v_company jsonb; v_branches jsonb; v_readings jsonb;
BEGIN
 IF auth.uid() IS NULL OR NOT public.tnc_is_platform_admin() THEN RAISE EXCEPTION 'Keine Berechtigung'; END IF;
 SELECT jsonb_build_object('id',c.id,'name',c.name) INTO v_company FROM public.companies c WHERE c.id=p_company_id;
 IF v_company IS NULL THEN RAISE EXCEPTION 'Unternehmen nicht gefunden'; END IF;
 SELECT coalesce(jsonb_agg(to_jsonb(b) ORDER BY b.name,b.id),'[]'::jsonb) INTO v_branches FROM public.branches b WHERE b.company_id=p_company_id;
 SELECT coalesce(jsonb_agg(to_jsonb(r) ORDER BY r.recorded_at DESC,r.id),'[]'::jsonb) INTO v_readings FROM (SELECT r.id,r.branch_id,r.reading_type,r.value,r.unit,r.recorded_at,r.note FROM public.readings r JOIN public.branches b ON b.id=r.branch_id WHERE b.company_id=p_company_id ORDER BY r.recorded_at DESC,r.id LIMIT 100) r;
 RETURN jsonb_build_object('company',v_company,'branches',v_branches,'readings',v_readings);
END; $$;

CREATE FUNCTION public.tnc_admin_correct_company(p_company_id uuid,p_name text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_before jsonb; v_after jsonb;
BEGIN
 IF auth.uid() IS NULL OR NOT public.tnc_is_platform_admin() THEN RAISE EXCEPTION 'Keine Berechtigung'; END IF;
 IF p_name IS NULL OR length(trim(p_name))<2 OR length(trim(p_name))>120 THEN RAISE EXCEPTION 'Ungültiger Unternehmensname'; END IF;
 SELECT jsonb_build_object('name',name) INTO v_before FROM public.companies WHERE id=p_company_id FOR UPDATE;
 IF v_before IS NULL THEN RAISE EXCEPTION 'Unternehmen nicht gefunden'; END IF;
 v_after:=jsonb_build_object('name',trim(p_name));
 IF v_before=v_after THEN RETURN; END IF;
 UPDATE public.companies SET name=trim(p_name) WHERE id=p_company_id;
 INSERT INTO public.admin_company_audit(actor_user_id,company_id,action,target_id,before_values,after_values) VALUES(auth.uid(),p_company_id,'company_name_corrected',p_company_id,v_before,v_after);
END; $$;

CREATE FUNCTION public.tnc_admin_correct_branch(p_company_id uuid,p_branch_id uuid,p_city text,p_area_sqm numeric)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_before jsonb; v_after jsonb;
BEGIN
 IF auth.uid() IS NULL OR NOT public.tnc_is_platform_admin() THEN RAISE EXCEPTION 'Keine Berechtigung'; END IF;
 IF length(coalesce(trim(p_city),''))>80 OR (p_area_sqm IS NOT NULL AND (p_area_sqm::text IN ('NaN','Infinity','-Infinity') OR p_area_sqm<=0 OR p_area_sqm>1000000)) THEN RAISE EXCEPTION 'Ungültiger Ort oder Fläche'; END IF;
 PERFORM 1 FROM public.companies WHERE id=p_company_id;
 IF NOT FOUND THEN RAISE EXCEPTION 'Unternehmen nicht gefunden'; END IF;
 SELECT jsonb_build_object('city',city,'area_sqm',area_sqm) INTO v_before FROM public.branches WHERE id=p_branch_id AND company_id=p_company_id FOR UPDATE;
 IF v_before IS NULL THEN RAISE EXCEPTION 'Filiale gehört nicht zum Unternehmen'; END IF;
 v_after:=jsonb_build_object('city',nullif(trim(p_city),''),'area_sqm',p_area_sqm);
 IF v_before=v_after THEN RETURN; END IF;
 UPDATE public.branches SET city=nullif(trim(p_city),''),area_sqm=p_area_sqm WHERE id=p_branch_id AND company_id=p_company_id;
 INSERT INTO public.admin_company_audit(actor_user_id,company_id,action,target_id,before_values,after_values) VALUES(auth.uid(),p_company_id,'branch_details_corrected',p_branch_id,v_before,v_after);
END; $$;
REVOKE ALL ON FUNCTION public.tnc_admin_list_companies() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.tnc_admin_company_workspace(uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.tnc_admin_correct_company(uuid,text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.tnc_admin_correct_branch(uuid,uuid,text,numeric) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.tnc_admin_list_companies(), public.tnc_admin_company_workspace(uuid), public.tnc_admin_correct_company(uuid,text), public.tnc_admin_correct_branch(uuid,uuid,text,numeric) TO authenticated;