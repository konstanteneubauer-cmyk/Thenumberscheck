CREATE TABLE public.registration_requests (
  id UUID NOT NULL DEFAULT gen_random_uuid() PRIMARY KEY,
  user_id UUID NOT NULL UNIQUE,
  company_name TEXT NOT NULL,
  email TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending',
  company_id UUID REFERENCES public.companies(id),
  reviewed_by UUID,
  reviewed_at TIMESTAMP WITH TIME ZONE,
  created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
  updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now()
);

GRANT SELECT ON public.registration_requests TO authenticated;
GRANT ALL ON public.registration_requests TO service_role;

ALTER TABLE public.registration_requests ENABLE ROW LEVEL SECURITY;

CREATE POLICY "registration_requests_read_own"
  ON public.registration_requests
  FOR SELECT
  TO authenticated
  USING (user_id = (SELECT auth.uid()));

CREATE POLICY "registration_requests_read_admin"
  ON public.registration_requests
  FOR SELECT
  TO authenticated
  USING ((SELECT public.tnc_is_platform_admin()));

CREATE OR REPLACE FUNCTION public.tnc_validate_registration_request()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  NEW.company_name := trim(COALESCE(NEW.company_name, ''));
  IF length(NEW.company_name) < 2 OR length(NEW.company_name) > 120 THEN
    RAISE EXCEPTION 'Ungültiger Unternehmensname';
  END IF;

  IF NEW.status NOT IN ('pending', 'approved', 'rejected') THEN
    RAISE EXCEPTION 'Ungültiger Antragsstatus';
  END IF;

  IF TG_OP = 'UPDATE' THEN
    NEW.updated_at := now();
  END IF;

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.tnc_validate_registration_request() FROM PUBLIC, anon, authenticated;

CREATE TRIGGER trg_tnc_validate_registration_request
  BEFORE INSERT OR UPDATE ON public.registration_requests
  FOR EACH ROW
  EXECUTE FUNCTION public.tnc_validate_registration_request();

CREATE OR REPLACE FUNCTION public.tnc_handle_new_registration()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_company TEXT;
BEGIN
  v_company := NULLIF(trim(COALESCE(NEW.raw_user_meta_data ->> 'tnc_registration_company', '')), '');
  IF v_company IS NOT NULL
     AND length(v_company) >= 2
     AND length(v_company) <= 120
     AND NEW.email IS NOT NULL THEN
    INSERT INTO public.registration_requests (user_id, company_name, email, status)
    VALUES (NEW.id, v_company, NEW.email, 'pending')
    ON CONFLICT (user_id) DO NOTHING;
  END IF;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.tnc_handle_new_registration() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS on_auth_user_created_tnc_registration ON auth.users;
CREATE TRIGGER on_auth_user_created_tnc_registration
  AFTER INSERT ON auth.users
  FOR EACH ROW
  EXECUTE FUNCTION public.tnc_handle_new_registration();

CREATE OR REPLACE FUNCTION public.tnc_submit_registration_request(p_company_name TEXT)
RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_user_id UUID;
  v_email TEXT;
  v_company TEXT;
  v_existing_id UUID;
  v_new_id UUID;
BEGIN
  v_user_id := auth.uid();
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Anmeldung erforderlich';
  END IF;

  IF public.tnc_is_platform_admin() THEN
    RAISE EXCEPTION 'Administratorkonten können keinen Registrierungsantrag stellen';
  END IF;

  IF EXISTS (SELECT 1 FROM public.company_members WHERE user_id = v_user_id) THEN
    RAISE EXCEPTION 'Konto ist bereits einem Unternehmen zugeordnet';
  END IF;

  SELECT id INTO v_existing_id
  FROM public.registration_requests
  WHERE user_id = v_user_id;

  IF v_existing_id IS NOT NULL THEN
    RETURN v_existing_id;
  END IF;

  v_company := trim(COALESCE(p_company_name, ''));
  IF length(v_company) < 2 OR length(v_company) > 120 THEN
    RAISE EXCEPTION 'Ungültiger Unternehmensname';
  END IF;

  SELECT email INTO v_email FROM auth.users WHERE id = v_user_id;
  IF v_email IS NULL THEN
    RAISE EXCEPTION 'E-Mail-Adresse fehlt';
  END IF;

  INSERT INTO public.registration_requests (user_id, company_name, email, status)
  VALUES (v_user_id, v_company, v_email, 'pending')
  RETURNING id INTO v_new_id;

  RETURN v_new_id;
END;
$$;

REVOKE ALL ON FUNCTION public.tnc_submit_registration_request(TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.tnc_submit_registration_request(TEXT) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.tnc_approve_registration_request(p_request_id UUID)
RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_req public.registration_requests%ROWTYPE;
  v_company_id UUID;
BEGIN
  IF NOT public.tnc_is_platform_admin() THEN
    RAISE EXCEPTION 'Keine Berechtigung';
  END IF;

  SELECT * INTO v_req
  FROM public.registration_requests
  WHERE id = p_request_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Registrierungsantrag nicht gefunden';
  END IF;

  IF v_req.status = 'approved' AND v_req.company_id IS NOT NULL THEN
    RETURN v_req.company_id;
  END IF;

  IF v_req.status <> 'pending' THEN
    RAISE EXCEPTION 'Nur offene Anträge können freigegeben werden';
  END IF;

  SELECT company_id INTO v_company_id
  FROM public.company_members
  WHERE user_id = v_req.user_id
  LIMIT 1;

  IF v_company_id IS NULL THEN
    INSERT INTO public.companies (name)
    VALUES (trim(v_req.company_name))
    RETURNING id INTO v_company_id;

    INSERT INTO public.company_members (company_id, user_id, role)
    VALUES (v_company_id, v_req.user_id, 'leitung');
  END IF;

  UPDATE public.registration_requests
  SET status = 'approved',
      company_id = v_company_id,
      reviewed_by = auth.uid(),
      reviewed_at = now(),
      updated_at = now()
  WHERE id = p_request_id;

  RETURN v_company_id;
END;
$$;

REVOKE ALL ON FUNCTION public.tnc_approve_registration_request(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.tnc_approve_registration_request(UUID) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.tnc_reject_registration_request(p_request_id UUID)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_req public.registration_requests%ROWTYPE;
BEGIN
  IF NOT public.tnc_is_platform_admin() THEN
    RAISE EXCEPTION 'Keine Berechtigung';
  END IF;

  SELECT * INTO v_req
  FROM public.registration_requests
  WHERE id = p_request_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Registrierungsantrag nicht gefunden';
  END IF;

  IF v_req.status = 'rejected' THEN
    RETURN;
  END IF;

  IF v_req.status <> 'pending' THEN
    RAISE EXCEPTION 'Nur offene Anträge können abgelehnt werden';
  END IF;

  UPDATE public.registration_requests
  SET status = 'rejected',
      reviewed_by = auth.uid(),
      reviewed_at = now(),
      updated_at = now()
  WHERE id = p_request_id;
END;
$$;

REVOKE ALL ON FUNCTION public.tnc_reject_registration_request(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.tnc_reject_registration_request(UUID) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.tnc_create_company(company_name TEXT)
RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  new_company_id UUID;
  current_user_id UUID;
BEGIN
  current_user_id := auth.uid();

  IF current_user_id IS NULL THEN
    RAISE EXCEPTION 'Anmeldung erforderlich';
  END IF;

  IF NOT public.tnc_is_platform_admin() THEN
    RAISE EXCEPTION 'Direkte Unternehmensanlage ist nicht freigegeben. Bitte warten Sie auf die Freigabe durch TheNumbersCheck.';
  END IF;

  IF company_name IS NULL
     OR length(trim(company_name)) < 2
     OR length(trim(company_name)) > 120 THEN
    RAISE EXCEPTION 'Ungültiger Unternehmensname';
  END IF;

  INSERT INTO public.companies (name)
  VALUES (trim(company_name))
  RETURNING id INTO new_company_id;

  INSERT INTO public.company_members (
    company_id,
    user_id,
    role
  )
  VALUES (
    new_company_id,
    current_user_id,
    'leitung'
  );

  RETURN new_company_id;
END;
$$;

REVOKE ALL ON FUNCTION public.tnc_create_company(TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.tnc_create_company(TEXT) TO authenticated, service_role;