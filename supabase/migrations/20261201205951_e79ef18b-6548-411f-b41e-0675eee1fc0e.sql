ALTER TABLE public.branches
  ADD COLUMN IF NOT EXISTS capacity_counts jsonb NOT NULL DEFAULT '{}'::jsonb;

CREATE TABLE IF NOT EXISTS public.company_setup (
  company_id uuid PRIMARY KEY REFERENCES public.companies(id) ON DELETE CASCADE,
  industry text,
  planned_branch_count integer CHECK (planned_branch_count IS NULL OR planned_branch_count >= 1),
  use_regional_managers boolean NOT NULL DEFAULT false,
  use_branch_managers boolean NOT NULL DEFAULT false,
  other_capacity_label text NOT NULL DEFAULT '',
  branch_drafts jsonb NOT NULL DEFAULT '[]'::jsonb,
  metric_config jsonb,
  current_step smallint NOT NULL DEFAULT 1 CHECK (current_step BETWEEN 1 AND 3),
  setup_completed boolean NOT NULL DEFAULT false,
  completed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

GRANT SELECT, INSERT, UPDATE ON public.company_setup TO authenticated;
GRANT ALL ON public.company_setup TO service_role;

ALTER TABLE public.company_setup ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS company_setup_read_own_company ON public.company_setup;
CREATE POLICY company_setup_read_own_company
  ON public.company_setup
  FOR SELECT
  TO authenticated
  USING (
    EXISTS (
      SELECT 1
      FROM public.company_members cm
      WHERE cm.company_id = company_setup.company_id
        AND cm.user_id = (SELECT auth.uid())
    )
  );

DROP POLICY IF EXISTS company_setup_read_administrator ON public.company_setup;
CREATE POLICY company_setup_read_administrator
  ON public.company_setup
  FOR SELECT
  TO authenticated
  USING ((SELECT public.tnc_is_platform_admin()));

DROP POLICY IF EXISTS company_setup_insert_leitung ON public.company_setup;
CREATE POLICY company_setup_insert_leitung
  ON public.company_setup
  FOR INSERT
  TO authenticated
  WITH CHECK (
    EXISTS (
      SELECT 1
      FROM public.company_members cm
      WHERE cm.company_id = company_setup.company_id
        AND cm.user_id = (SELECT auth.uid())
        AND cm.role = 'leitung'
    )
  );

DROP POLICY IF EXISTS company_setup_update_leitung ON public.company_setup;
CREATE POLICY company_setup_update_leitung
  ON public.company_setup
  FOR UPDATE
  TO authenticated
  USING (
    EXISTS (
      SELECT 1
      FROM public.company_members cm
      WHERE cm.company_id = company_setup.company_id
        AND cm.user_id = (SELECT auth.uid())
        AND cm.role = 'leitung'
    )
  )
  WITH CHECK (
    EXISTS (
      SELECT 1
      FROM public.company_members cm
      WHERE cm.company_id = company_setup.company_id
        AND cm.user_id = (SELECT auth.uid())
        AND cm.role = 'leitung'
    )
  );

CREATE OR REPLACE FUNCTION public.tnc_touch_company_setup_updated_at()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_company_setup_updated_at ON public.company_setup;
CREATE TRIGGER trg_company_setup_updated_at
  BEFORE UPDATE ON public.company_setup
  FOR EACH ROW
  EXECUTE FUNCTION public.tnc_touch_company_setup_updated_at();