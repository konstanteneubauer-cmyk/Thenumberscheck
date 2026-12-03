CREATE SCHEMA IF NOT EXISTS tnc_rls;
REVOKE ALL ON SCHEMA tnc_rls FROM public;
GRANT USAGE ON SCHEMA tnc_rls TO authenticated, service_role;

CREATE OR REPLACE FUNCTION tnc_rls.is_company_leader(p_company_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (SELECT 1 FROM public.company_members cm
    WHERE cm.company_id = p_company_id AND cm.user_id = auth.uid() AND cm.role = 'leitung')
$$;
CREATE OR REPLACE FUNCTION tnc_rls.branch_in_company(p_branch_id uuid, p_company_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (SELECT 1 FROM public.branches b WHERE b.id = p_branch_id AND b.company_id = p_company_id)
$$;
REVOKE EXECUTE ON FUNCTION tnc_rls.is_company_leader(uuid), tnc_rls.branch_in_company(uuid, uuid) FROM public, anon;
GRANT EXECUTE ON FUNCTION tnc_rls.is_company_leader(uuid), tnc_rls.branch_in_company(uuid, uuid) TO authenticated, service_role;

DROP POLICY purchases_leader_all ON public.purchases;
CREATE POLICY purchases_leader_all ON public.purchases FOR ALL TO authenticated
  USING (tnc_rls.is_company_leader(company_id))
  WITH CHECK (tnc_rls.is_company_leader(company_id) AND tnc_rls.branch_in_company(branch_id, company_id) AND created_by = auth.uid());
DROP POLICY order_plans_leader_all ON public.order_plans;
CREATE POLICY order_plans_leader_all ON public.order_plans FOR ALL TO authenticated
  USING (tnc_rls.is_company_leader(company_id))
  WITH CHECK (tnc_rls.is_company_leader(company_id) AND tnc_rls.branch_in_company(branch_id, company_id));
DROP POLICY supplier_shipping_quotes_leader_all ON public.supplier_shipping_quotes;
CREATE POLICY supplier_shipping_quotes_leader_all ON public.supplier_shipping_quotes FOR ALL TO authenticated
  USING (tnc_rls.is_company_leader(company_id)) WITH CHECK (tnc_rls.is_company_leader(company_id));
DROP POLICY closure_periods_leader_all ON public.closure_periods;
CREATE POLICY closure_periods_leader_all ON public.closure_periods FOR ALL TO authenticated
  USING (tnc_rls.is_company_leader(company_id))
  WITH CHECK (tnc_rls.is_company_leader(company_id) AND tnc_rls.branch_in_company(branch_id, company_id));

DROP FUNCTION public.tnc_is_company_leader(uuid);
DROP FUNCTION public.tnc_branch_in_company(uuid, uuid);

CREATE INDEX closure_periods_company_idx ON public.closure_periods(company_id);
CREATE INDEX closure_periods_branch_idx ON public.closure_periods(branch_id);
CREATE INDEX closure_periods_closed_idx ON public.closure_periods(closed_reading_id);
CREATE INDEX closure_periods_reopened_idx ON public.closure_periods(reopened_reading_id);
CREATE INDEX order_plans_branch_idx ON public.order_plans(branch_id);
CREATE INDEX purchases_branch_idx ON public.purchases(branch_id);