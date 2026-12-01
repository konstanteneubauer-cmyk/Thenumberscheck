ALTER FUNCTION public.tnc_admin_correct_company(uuid,text) SET SCHEMA tnc_private;
ALTER FUNCTION public.tnc_admin_correct_branch(uuid,uuid,text,numeric) SET SCHEMA tnc_private;
GRANT USAGE ON SCHEMA tnc_private TO authenticated;
CREATE FUNCTION public.tnc_admin_correct_company(p_company_id uuid,p_name text) RETURNS void LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$ BEGIN PERFORM tnc_private.tnc_admin_correct_company(p_company_id,p_name); END; $$;
CREATE FUNCTION public.tnc_admin_correct_branch(p_company_id uuid,p_branch_id uuid,p_city text,p_area_sqm numeric) RETURNS void LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$ BEGIN PERFORM tnc_private.tnc_admin_correct_branch(p_company_id,p_branch_id,p_city,p_area_sqm); END; $$;
REVOKE ALL ON FUNCTION public.tnc_admin_correct_company(uuid,text), public.tnc_admin_correct_branch(uuid,uuid,text,numeric) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.tnc_admin_correct_company(uuid,text), public.tnc_admin_correct_branch(uuid,uuid,text,numeric) TO authenticated;
CREATE INDEX admin_company_audit_company_idx ON public.admin_company_audit(company_id,created_at DESC);