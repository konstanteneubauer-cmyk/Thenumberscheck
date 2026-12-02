ALTER TABLE public.branch_members
  ADD COLUMN IF NOT EXISTS active boolean NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS must_change_password boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS revoked_at timestamptz,
  ADD COLUMN IF NOT EXISTS created_by uuid,
  ADD COLUMN IF NOT EXISTS password_changed_at timestamptz,
  ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT now();

CREATE INDEX IF NOT EXISTS branch_members_user_active_idx
  ON public.branch_members (user_id, active)
  WHERE active = true;

CREATE OR REPLACE FUNCTION public.tnc_touch_branch_members_updated_at()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  NEW.updated_at := now();
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.tnc_touch_branch_members_updated_at() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_branch_members_updated_at ON public.branch_members;
CREATE TRIGGER trg_branch_members_updated_at
  BEFORE UPDATE ON public.branch_members
  FOR EACH ROW EXECUTE FUNCTION public.tnc_touch_branch_members_updated_at();

CREATE OR REPLACE FUNCTION public.tnc_team_workspace()
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_company_id uuid;
  v_company_name text;
BEGIN
  SELECT cm.company_id, c.name INTO v_company_id, v_company_name
  FROM public.company_members cm
  JOIN public.companies c ON c.id = cm.company_id
  WHERE cm.user_id = auth.uid() AND cm.role = 'leitung'
  ORDER BY cm.created_at, cm.company_id
  LIMIT 1;

  IF v_company_id IS NULL THEN
    RAISE EXCEPTION 'team forbidden' USING ERRCODE = '42501';
  END IF;

  RETURN jsonb_build_object(
    'company', jsonb_build_object('id', v_company_id, 'name', v_company_name),
    'branches', (
      SELECT coalesce(jsonb_agg(jsonb_build_object('id', b.id, 'name', b.name, 'city', b.city) ORDER BY b.name, b.id), '[]'::jsonb)
      FROM public.branches b WHERE b.company_id = v_company_id
    ),
    'readers', (
      SELECT coalesce(jsonb_agg(jsonb_build_object(
        'user_id', bm.user_id,
        'alias', a.alias,
        'branch_id', b.id,
        'branch_name', b.name,
        'active', bm.active,
        'must_change_password', bm.must_change_password,
        'created_at', bm.created_at,
        'revoked_at', bm.revoked_at
      ) ORDER BY b.name, lower(coalesce(a.alias, '')), bm.user_id), '[]'::jsonb)
      FROM public.branch_members bm
      JOIN public.branches b ON b.id = bm.branch_id AND b.company_id = v_company_id
      JOIN public.company_members target ON target.user_id = bm.user_id AND target.company_id = v_company_id AND target.role = 'filialleiter'
      LEFT JOIN tnc_private.login_aliases a ON a.user_id = bm.user_id
      WHERE NOT EXISTS (SELECT 1 FROM tnc_private.platform_admins pa WHERE pa.user_id = bm.user_id)
        AND NOT EXISTS (SELECT 1 FROM public.company_members other WHERE other.user_id = bm.user_id AND other.role <> 'filialleiter')
    )
  );
END;
$$;

REVOKE ALL ON FUNCTION public.tnc_team_workspace() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.tnc_team_workspace() TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.tnc_team_prepare_create(p_branch_id uuid, p_alias text)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_company_id uuid;
  v_alias text := trim(coalesce(p_alias, ''));
BEGIN
  SELECT b.company_id INTO v_company_id
  FROM public.branches b
  JOIN public.company_members cm ON cm.company_id = b.company_id AND cm.user_id = auth.uid() AND cm.role = 'leitung'
  WHERE b.id = p_branch_id;

  IF v_company_id IS NULL THEN
    RAISE EXCEPTION 'team forbidden' USING ERRCODE = '42501';
  END IF;
  IF v_alias !~ '^[A-Za-z0-9._-]{3,30}$' THEN
    RAISE EXCEPTION 'invalid alias';
  END IF;
  IF EXISTS (SELECT 1 FROM tnc_private.login_aliases a WHERE lower(a.alias) = lower(v_alias))
     OR EXISTS (SELECT 1 FROM tnc_private.admin_invitations i WHERE i.revoked_at IS NULL AND lower(i.alias) = lower(v_alias)) THEN
    RAISE EXCEPTION 'alias unavailable';
  END IF;
  RETURN v_company_id;
END;
$$;

REVOKE ALL ON FUNCTION public.tnc_team_prepare_create(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.tnc_team_prepare_create(uuid, text) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.tnc_team_finalize_create(p_user_id uuid, p_branch_id uuid, p_alias text)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_company_id uuid;
  v_alias text := trim(coalesce(p_alias, ''));
BEGIN
  SELECT b.company_id INTO v_company_id
  FROM public.branches b
  JOIN public.company_members cm ON cm.company_id = b.company_id AND cm.user_id = auth.uid() AND cm.role = 'leitung'
  WHERE b.id = p_branch_id;

  IF v_company_id IS NULL THEN
    RAISE EXCEPTION 'team forbidden' USING ERRCODE = '42501';
  END IF;
  IF v_alias !~ '^[A-Za-z0-9._-]{3,30}$' THEN
    RAISE EXCEPTION 'invalid alias';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM auth.users u
    WHERE u.id = p_user_id
      AND lower(u.email) LIKE '%@readers.tnc.invalid'
      AND u.raw_user_meta_data ->> 'tnc_reader_account' = 'true'
  ) THEN
    RAISE EXCEPTION 'invalid reader account';
  END IF;
  IF EXISTS (SELECT 1 FROM public.company_members cm WHERE cm.user_id = p_user_id)
     OR EXISTS (SELECT 1 FROM public.branch_members bm WHERE bm.user_id = p_user_id)
     OR EXISTS (SELECT 1 FROM public.registration_requests rr WHERE rr.user_id = p_user_id)
     OR EXISTS (SELECT 1 FROM tnc_private.platform_admins pa WHERE pa.user_id = p_user_id)
     OR EXISTS (SELECT 1 FROM tnc_private.admin_invitations i WHERE i.invited_user_id = p_user_id OR i.activated_user_id = p_user_id) THEN
    RAISE EXCEPTION 'invalid reader account';
  END IF;
  IF EXISTS (SELECT 1 FROM tnc_private.login_aliases a WHERE lower(a.alias) = lower(v_alias))
     OR EXISTS (SELECT 1 FROM tnc_private.admin_invitations i WHERE i.revoked_at IS NULL AND lower(i.alias) = lower(v_alias)) THEN
    RAISE EXCEPTION 'alias unavailable';
  END IF;

  INSERT INTO tnc_private.login_aliases (user_id, alias) VALUES (p_user_id, v_alias);
  INSERT INTO public.company_members (company_id, user_id, role) VALUES (v_company_id, p_user_id, 'filialleiter');
  INSERT INTO public.branch_members (branch_id, user_id, active, must_change_password, created_by)
  VALUES (p_branch_id, p_user_id, true, true, auth.uid());
EXCEPTION WHEN unique_violation THEN
  RAISE EXCEPTION 'alias unavailable';
END;
$$;

REVOKE ALL ON FUNCTION public.tnc_team_finalize_create(uuid, uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.tnc_team_finalize_create(uuid, uuid, text) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.tnc_team_prepare_password_reset(p_user_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM public.branch_members bm
    JOIN public.branches b ON b.id = bm.branch_id
    JOIN public.company_members leader ON leader.company_id = b.company_id AND leader.user_id = auth.uid() AND leader.role = 'leitung'
    JOIN public.company_members target ON target.company_id = b.company_id AND target.user_id = bm.user_id AND target.role = 'filialleiter'
    WHERE bm.user_id = p_user_id AND bm.active = true
      AND NOT EXISTS (SELECT 1 FROM tnc_private.platform_admins pa WHERE pa.user_id = bm.user_id)
      AND NOT EXISTS (SELECT 1 FROM public.company_members other WHERE other.user_id = bm.user_id AND other.role <> 'filialleiter')
  ) THEN
    RAISE EXCEPTION 'reader not found';
  END IF;

  UPDATE public.branch_members
  SET must_change_password = true, password_changed_at = NULL
  WHERE user_id = p_user_id AND active = true;
END;
$$;

REVOKE ALL ON FUNCTION public.tnc_team_prepare_password_reset(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.tnc_team_prepare_password_reset(uuid) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.tnc_team_revoke_reader(p_user_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM public.branch_members bm
    JOIN public.branches b ON b.id = bm.branch_id
    JOIN public.company_members leader ON leader.company_id = b.company_id AND leader.user_id = auth.uid() AND leader.role = 'leitung'
    JOIN public.company_members target ON target.company_id = b.company_id AND target.user_id = bm.user_id AND target.role = 'filialleiter'
    WHERE bm.user_id = p_user_id AND bm.active = true
      AND NOT EXISTS (SELECT 1 FROM tnc_private.platform_admins pa WHERE pa.user_id = bm.user_id)
      AND NOT EXISTS (SELECT 1 FROM public.company_members other WHERE other.user_id = bm.user_id AND other.role <> 'filialleiter')
  ) THEN
    RAISE EXCEPTION 'reader not found';
  END IF;

  UPDATE public.branch_members
  SET active = false, revoked_at = now(), must_change_password = true
  WHERE user_id = p_user_id AND active = true;
END;
$$;

REVOKE ALL ON FUNCTION public.tnc_team_revoke_reader(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.tnc_team_revoke_reader(uuid) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.tnc_reader_workspace()
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_count integer;
  v_company_id uuid;
  v_company_name text;
  v_branch_id uuid;
  v_branch_name text;
  v_branch_city text;
  v_must_change boolean;
  v_alias text;
BEGIN
  SELECT count(*) INTO v_count
  FROM public.branch_members bm
  JOIN public.company_members cm ON cm.user_id = bm.user_id AND cm.role = 'filialleiter'
  JOIN public.branches b ON b.id = bm.branch_id AND b.company_id = cm.company_id
  WHERE bm.user_id = auth.uid() AND bm.active = true;

  IF v_count = 0 THEN
    RAISE EXCEPTION 'reader access revoked' USING ERRCODE = '42501';
  ELSIF v_count > 1 THEN
    RAISE EXCEPTION 'reader assignment ambiguous';
  END IF;

  SELECT cm.company_id, c.name, b.id, b.name, b.city, bm.must_change_password, a.alias
  INTO v_company_id, v_company_name, v_branch_id, v_branch_name, v_branch_city, v_must_change, v_alias
  FROM public.branch_members bm
  JOIN public.company_members cm ON cm.user_id = bm.user_id AND cm.role = 'filialleiter'
  JOIN public.branches b ON b.id = bm.branch_id AND b.company_id = cm.company_id
  JOIN public.companies c ON c.id = cm.company_id
  LEFT JOIN tnc_private.login_aliases a ON a.user_id = bm.user_id
  WHERE bm.user_id = auth.uid() AND bm.active = true
  LIMIT 1;

  IF v_must_change THEN
    RETURN jsonb_build_object(
      'company', jsonb_build_object('id', v_company_id, 'name', v_company_name),
      'branch', jsonb_build_object('id', v_branch_id, 'name', v_branch_name, 'city', v_branch_city),
      'alias', v_alias, 'must_change_password', true, 'materials', '[]'::jsonb, 'readings', '[]'::jsonb
    );
  END IF;

  RETURN jsonb_build_object(
    'company', jsonb_build_object('id', v_company_id, 'name', v_company_name),
    'branch', jsonb_build_object('id', v_branch_id, 'name', v_branch_name, 'city', v_branch_city),
    'alias', v_alias,
    'must_change_password', false,
    'materials', (
      SELECT coalesce(jsonb_agg(jsonb_build_object('id', m.id, 'name', m.name, 'unit', m.unit) ORDER BY m.name, m.id), '[]'::jsonb)
      FROM public.materials m WHERE m.company_id = v_company_id AND m.active = true
    ),
    'readings', (
      SELECT coalesce(jsonb_agg(jsonb_build_object(
        'id', r.id, 'reading_type', r.reading_type, 'value', r.value, 'unit', r.unit,
        'recorded_at', r.recorded_at, 'note', r.note, 'material_name', m.name
      ) ORDER BY r.recorded_at DESC, r.id), '[]'::jsonb)
      FROM (SELECT * FROM public.readings WHERE branch_id = v_branch_id ORDER BY recorded_at DESC, id LIMIT 200) r
      LEFT JOIN public.materials m ON m.id = r.material_id
    )
  );
END;
$$;

REVOKE ALL ON FUNCTION public.tnc_reader_workspace() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.tnc_reader_workspace() TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.tnc_reader_complete_password_change()
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.branch_members WHERE user_id = auth.uid() AND active = true) THEN
    RAISE EXCEPTION 'reader access revoked' USING ERRCODE = '42501';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.branch_members WHERE user_id = auth.uid() AND active = true AND must_change_password = true) THEN
    RAISE EXCEPTION 'password change not required';
  END IF;

  UPDATE public.branch_members
  SET must_change_password = false, password_changed_at = now()
  WHERE user_id = auth.uid() AND active = true AND must_change_password = true;
END;
$$;

REVOKE ALL ON FUNCTION public.tnc_reader_complete_password_change() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.tnc_reader_complete_password_change() TO authenticated, service_role;

DROP POLICY IF EXISTS companies_read_own ON public.companies;
CREATE POLICY companies_read_own ON public.companies
FOR SELECT TO authenticated
USING (
  EXISTS (
    SELECT 1 FROM public.company_members cm
    WHERE cm.company_id = companies.id AND cm.user_id = (SELECT auth.uid())
      AND (cm.role = 'leitung' OR (cm.role = 'filialleiter' AND EXISTS (
        SELECT 1 FROM public.branch_members bm JOIN public.branches b ON b.id = bm.branch_id
        WHERE bm.user_id = (SELECT auth.uid()) AND bm.active = true AND b.company_id = companies.id
      )))
  )
);

DROP POLICY IF EXISTS branches_read_allowed ON public.branches;
CREATE POLICY branches_read_allowed ON public.branches
FOR SELECT TO authenticated
USING (
  EXISTS (
    SELECT 1 FROM public.company_members cm
    WHERE cm.company_id = branches.company_id AND cm.user_id = (SELECT auth.uid())
      AND (cm.role = 'leitung' OR (cm.role = 'filialleiter' AND EXISTS (
        SELECT 1 FROM public.branch_members bm
        WHERE bm.branch_id = branches.id AND bm.user_id = (SELECT auth.uid())
          AND bm.active = true AND bm.must_change_password = false
      )))
  )
);

DROP POLICY IF EXISTS materials_read_own_company ON public.materials;
CREATE POLICY materials_read_own_company ON public.materials
FOR SELECT TO authenticated
USING (
  EXISTS (
    SELECT 1 FROM public.company_members cm
    WHERE cm.company_id = materials.company_id AND cm.user_id = (SELECT auth.uid())
      AND (cm.role = 'leitung' OR (cm.role = 'filialleiter' AND EXISTS (
        SELECT 1 FROM public.branch_members bm JOIN public.branches b ON b.id = bm.branch_id
        WHERE bm.user_id = (SELECT auth.uid()) AND bm.active = true AND bm.must_change_password = false
          AND b.company_id = materials.company_id
      )))
  )
);

DROP POLICY IF EXISTS company_setup_read_allowed ON public.company_setup;
CREATE POLICY company_setup_read_allowed ON public.company_setup
FOR SELECT TO authenticated
USING (
  (SELECT public.tnc_is_platform_admin()) OR EXISTS (
    SELECT 1 FROM public.company_members cm
    WHERE cm.company_id = company_setup.company_id AND cm.user_id = (SELECT auth.uid())
      AND (cm.role = 'leitung' OR (cm.role = 'filialleiter' AND EXISTS (
        SELECT 1 FROM public.branch_members bm JOIN public.branches b ON b.id = bm.branch_id
        WHERE bm.user_id = (SELECT auth.uid()) AND bm.active = true AND bm.must_change_password = false
          AND b.company_id = company_setup.company_id
      )))
  )
);

DROP POLICY IF EXISTS readings_read_allowed ON public.readings;
CREATE POLICY readings_read_allowed ON public.readings
FOR SELECT TO authenticated
USING (
  EXISTS (
    SELECT 1 FROM public.branches b
    JOIN public.company_members cm ON cm.company_id = b.company_id
    WHERE b.id = readings.branch_id AND cm.user_id = (SELECT auth.uid())
      AND (cm.role = 'leitung' OR (cm.role = 'filialleiter' AND EXISTS (
        SELECT 1 FROM public.branch_members bm
        WHERE bm.branch_id = b.id AND bm.user_id = (SELECT auth.uid())
          AND bm.active = true AND bm.must_change_password = false
      )))
  )
);

DROP POLICY IF EXISTS readings_insert_allowed ON public.readings;
CREATE POLICY readings_insert_allowed ON public.readings
FOR INSERT TO authenticated
WITH CHECK (
  EXISTS (
    SELECT 1 FROM public.branches b
    JOIN public.company_members cm ON cm.company_id = b.company_id
    WHERE b.id = readings.branch_id AND cm.user_id = (SELECT auth.uid())
      AND (cm.role = 'leitung' OR (cm.role = 'filialleiter' AND EXISTS (
        SELECT 1 FROM public.branch_members bm
        WHERE bm.branch_id = b.id AND bm.user_id = (SELECT auth.uid())
          AND bm.active = true AND bm.must_change_password = false
      )))
      AND (
        (readings.reading_type = 'strom' AND readings.material_id IS NULL AND readings.unit = 'kWh')
        OR (readings.reading_type = 'wasser' AND readings.material_id IS NULL AND readings.unit = 'm³')
        OR (readings.reading_type = 'betriebsmittel' AND EXISTS (
          SELECT 1 FROM public.materials m
          WHERE m.id = readings.material_id AND m.company_id = b.company_id AND m.active = true AND m.unit = readings.unit
            AND (m.unit IN ('Liter', 'kg') OR readings.value = trunc(readings.value))
        ))
      )
  )
);