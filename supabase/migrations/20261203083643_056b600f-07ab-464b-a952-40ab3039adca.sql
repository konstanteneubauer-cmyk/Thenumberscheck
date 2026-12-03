CREATE OR REPLACE FUNCTION public.tnc_is_company_leader(p_company_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (SELECT 1 FROM public.company_members cm
    WHERE cm.company_id = p_company_id AND cm.user_id = auth.uid() AND cm.role = 'leitung')
$$;
REVOKE EXECUTE ON FUNCTION public.tnc_is_company_leader(uuid) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.tnc_is_company_leader(uuid) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.tnc_branch_in_company(p_branch_id uuid, p_company_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (SELECT 1 FROM public.branches b WHERE b.id = p_branch_id AND b.company_id = p_company_id)
$$;
REVOKE EXECUTE ON FUNCTION public.tnc_branch_in_company(uuid, uuid) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.tnc_branch_in_company(uuid, uuid) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.tnc_touch_updated_at()
RETURNS trigger LANGUAGE plpgsql SET search_path = public AS $$
BEGIN NEW.updated_at = now(); RETURN NEW; END $$;

CREATE TABLE public.purchases (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL REFERENCES public.companies(id),
  branch_id uuid NOT NULL REFERENCES public.branches(id),
  article text NOT NULL CHECK (length(btrim(article)) BETWEEN 1 AND 120),
  supplier text NOT NULL CHECK (length(btrim(supplier)) BETWEEN 1 AND 120),
  purchased_on date NOT NULL,
  pack_count numeric NOT NULL CHECK (pack_count > 0),
  units_per_pack numeric NOT NULL CHECK (units_per_pack > 0),
  base_unit text NOT NULL CHECK (length(btrim(base_unit)) BETWEEN 1 AND 30),
  price_total numeric NOT NULL CHECK (price_total >= 0),
  delivery_cost numeric NOT NULL CHECK (delivery_cost >= 0),
  price_basis text NOT NULL CHECK (price_basis IN ('netto','brutto')),
  vat_rate numeric NOT NULL CHECK (vat_rate >= 0 AND vat_rate < 100),
  created_by uuid NOT NULL DEFAULT auth.uid(),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
GRANT SELECT, INSERT, UPDATE, DELETE ON public.purchases TO authenticated;
GRANT ALL ON public.purchases TO service_role;
ALTER TABLE public.purchases ENABLE ROW LEVEL SECURITY;
CREATE POLICY purchases_leader_all ON public.purchases FOR ALL TO authenticated
  USING (public.tnc_is_company_leader(company_id))
  WITH CHECK (public.tnc_is_company_leader(company_id) AND public.tnc_branch_in_company(branch_id, company_id) AND created_by = auth.uid());
CREATE INDEX purchases_company_idx ON public.purchases(company_id, purchased_on);
CREATE TRIGGER purchases_touch BEFORE UPDATE ON public.purchases FOR EACH ROW EXECUTE FUNCTION public.tnc_touch_updated_at();

CREATE TABLE public.order_plans (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL REFERENCES public.companies(id),
  branch_id uuid NOT NULL REFERENCES public.branches(id),
  supplier text NOT NULL CHECK (length(btrim(supplier)) BETWEEN 1 AND 120),
  article text NOT NULL CHECK (length(btrim(article)) BETWEEN 1 AND 120),
  quantity numeric NOT NULL CHECK (quantity > 0),
  unit text NOT NULL CHECK (length(btrim(unit)) BETWEEN 1 AND 30),
  window_start date NOT NULL,
  window_end date NOT NULL,
  separate_shipping_cost numeric NOT NULL CHECK (separate_shipping_cost >= 0),
  distribution_cost numeric NOT NULL CHECK (distribution_cost >= 0),
  status text NOT NULL DEFAULT 'offen' CHECK (status IN ('offen','erledigt')),
  created_by uuid NOT NULL DEFAULT auth.uid(),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (window_end >= window_start)
);
GRANT SELECT, INSERT, UPDATE, DELETE ON public.order_plans TO authenticated;
GRANT ALL ON public.order_plans TO service_role;
ALTER TABLE public.order_plans ENABLE ROW LEVEL SECURITY;
CREATE POLICY order_plans_leader_all ON public.order_plans FOR ALL TO authenticated
  USING (public.tnc_is_company_leader(company_id))
  WITH CHECK (public.tnc_is_company_leader(company_id) AND public.tnc_branch_in_company(branch_id, company_id));
CREATE INDEX order_plans_company_idx ON public.order_plans(company_id, status);
CREATE TRIGGER order_plans_touch BEFORE UPDATE ON public.order_plans FOR EACH ROW EXECUTE FUNCTION public.tnc_touch_updated_at();

CREATE TABLE public.supplier_shipping_quotes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL REFERENCES public.companies(id),
  supplier text NOT NULL CHECK (length(btrim(supplier)) BETWEEN 1 AND 120),
  unit text NOT NULL CHECK (length(btrim(unit)) BETWEEN 1 AND 30),
  shared_shipping_cost numeric NOT NULL CHECK (shared_shipping_cost >= 0),
  max_quantity numeric NOT NULL CHECK (max_quantity > 0),
  created_by uuid NOT NULL DEFAULT auth.uid(),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX supplier_shipping_quotes_key ON public.supplier_shipping_quotes(company_id, lower(btrim(supplier)), lower(btrim(unit)));
GRANT SELECT, INSERT, UPDATE, DELETE ON public.supplier_shipping_quotes TO authenticated;
GRANT ALL ON public.supplier_shipping_quotes TO service_role;
ALTER TABLE public.supplier_shipping_quotes ENABLE ROW LEVEL SECURITY;
CREATE POLICY supplier_shipping_quotes_leader_all ON public.supplier_shipping_quotes FOR ALL TO authenticated
  USING (public.tnc_is_company_leader(company_id)) WITH CHECK (public.tnc_is_company_leader(company_id));
CREATE TRIGGER supplier_shipping_quotes_touch BEFORE UPDATE ON public.supplier_shipping_quotes FOR EACH ROW EXECUTE FUNCTION public.tnc_touch_updated_at();

CREATE TABLE public.closure_periods (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL REFERENCES public.companies(id),
  branch_id uuid NOT NULL REFERENCES public.branches(id),
  reading_type text NOT NULL CHECK (reading_type IN ('strom','wasser')),
  closed_reading_id uuid NOT NULL REFERENCES public.readings(id),
  reopened_reading_id uuid NOT NULL REFERENCES public.readings(id),
  note text CHECK (note IS NULL OR length(note) <= 300),
  created_by uuid NOT NULL DEFAULT auth.uid(),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (closed_reading_id <> reopened_reading_id)
);
GRANT SELECT, INSERT, UPDATE, DELETE ON public.closure_periods TO authenticated;
GRANT ALL ON public.closure_periods TO service_role;
ALTER TABLE public.closure_periods ENABLE ROW LEVEL SECURITY;
CREATE POLICY closure_periods_leader_all ON public.closure_periods FOR ALL TO authenticated
  USING (public.tnc_is_company_leader(company_id))
  WITH CHECK (public.tnc_is_company_leader(company_id) AND public.tnc_branch_in_company(branch_id, company_id));
CREATE TRIGGER closure_periods_touch BEFORE UPDATE ON public.closure_periods FOR EACH ROW EXECUTE FUNCTION public.tnc_touch_updated_at();

CREATE OR REPLACE FUNCTION public.tnc_validate_closure_period()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE c public.readings; r public.readings;
BEGIN
  SELECT * INTO c FROM public.readings WHERE id = NEW.closed_reading_id;
  SELECT * INTO r FROM public.readings WHERE id = NEW.reopened_reading_id;
  IF c.id IS NULL OR r.id IS NULL
     OR c.branch_id <> NEW.branch_id OR r.branch_id <> NEW.branch_id
     OR c.reading_type <> NEW.reading_type OR r.reading_type <> NEW.reading_type
     OR c.unit <> r.unit OR c.recorded_at >= r.recorded_at THEN
    RAISE EXCEPTION 'closure readings must belong to the same branch and meter and be in order' USING ERRCODE = '22023';
  END IF;
  RETURN NEW;
END $$;
REVOKE EXECUTE ON FUNCTION public.tnc_validate_closure_period() FROM public, anon, authenticated;
CREATE TRIGGER closure_periods_validate BEFORE INSERT OR UPDATE ON public.closure_periods FOR EACH ROW EXECUTE FUNCTION public.tnc_validate_closure_period();
CREATE TRIGGER purchases_branch_guard BEFORE INSERT OR UPDATE ON public.purchases FOR EACH ROW EXECUTE FUNCTION public.tnc_touch_updated_at();
DROP TRIGGER purchases_branch_guard ON public.purchases;