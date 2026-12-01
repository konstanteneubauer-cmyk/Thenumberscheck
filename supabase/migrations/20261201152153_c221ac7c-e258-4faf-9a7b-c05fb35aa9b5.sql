CREATE INDEX idx_registration_requests_company_id
  ON public.registration_requests (company_id)
  WHERE company_id IS NOT NULL;

DROP POLICY IF EXISTS "registration_requests_read_own" ON public.registration_requests;
DROP POLICY IF EXISTS "registration_requests_read_admin" ON public.registration_requests;

CREATE POLICY "registration_requests_read_own_or_admin"
  ON public.registration_requests
  FOR SELECT
  TO authenticated
  USING (
    user_id = (SELECT auth.uid())
    OR (SELECT public.tnc_is_platform_admin())
  );