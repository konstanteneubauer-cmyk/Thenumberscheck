DROP POLICY IF EXISTS company_setup_read_own_company ON public.company_setup;
DROP POLICY IF EXISTS company_setup_read_administrator ON public.company_setup;
DROP POLICY IF EXISTS company_setup_read_allowed ON public.company_setup;

CREATE POLICY company_setup_read_allowed
  ON public.company_setup
  FOR SELECT
  TO authenticated
  USING (
    (SELECT public.tnc_is_platform_admin())
    OR EXISTS (
      SELECT 1
      FROM public.company_members cm
      WHERE cm.company_id = company_setup.company_id
        AND cm.user_id = (SELECT auth.uid())
    )
  );