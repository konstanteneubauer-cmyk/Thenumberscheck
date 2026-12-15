CREATE OR REPLACE FUNCTION public.tnc_save_metrics(
  p_company_id uuid,
  p_expected_updated_at timestamptz,
  p_config jsonb,
  p_materials jsonb,
  p_complete boolean
)
RETURNS timestamptz
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path TO ''
AS $function$
DECLARE
  v_uid uuid := auth.uid();
  v_current timestamptz;
  v_result timestamptz;
  v_mat jsonb;
  v_id uuid;
  v_name text;
  v_unit text;
  v_active boolean;
  v_is_new boolean;
  v_rows integer;
  v_seen_ids uuid[] := ARRAY[]::uuid[];
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Anmeldung erforderlich' USING ERRCODE = '42501';
  END IF;
  IF p_company_id IS NULL OR p_complete IS NULL THEN
    RAISE EXCEPTION 'Ungültige Eingabe' USING ERRCODE = '22023';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.company_members cm
    WHERE cm.company_id = p_company_id AND cm.user_id = v_uid AND cm.role = 'leitung'
  ) THEN
    RAISE EXCEPTION 'Keine Berechtigung' USING ERRCODE = '42501';
  END IF;

  IF p_config IS NULL
     OR jsonb_typeof(p_config) IS DISTINCT FROM 'object'
     OR jsonb_typeof(p_config -> 'items') IS DISTINCT FROM 'array'
     OR NOT (p_config ? 'groups')
     OR jsonb_typeof(p_config -> 'groups') NOT IN ('object', 'array') THEN
    RAISE EXCEPTION 'Ungültige Kennzahlen-Konfiguration' USING ERRCODE = '22023';
  END IF;
  IF p_materials IS NULL OR jsonb_typeof(p_materials) IS DISTINCT FROM 'array' THEN
    RAISE EXCEPTION 'Ungültige Artikelliste' USING ERRCODE = '22023';
  END IF;

  -- Optimistische Sperre auf company_setup
  IF p_expected_updated_at IS NOT NULL THEN
    SELECT s.updated_at INTO v_current
    FROM public.company_setup s
    WHERE s.company_id = p_company_id
    FOR UPDATE;
    IF NOT FOUND OR v_current IS DISTINCT FROM p_expected_updated_at THEN
      RAISE EXCEPTION 'Einstellungen wurden zwischenzeitlich geändert' USING ERRCODE = '40001';
    END IF;
  ELSE
    IF EXISTS (SELECT 1 FROM public.company_setup s WHERE s.company_id = p_company_id) THEN
      RAISE EXCEPTION 'Einstellungen wurden zwischenzeitlich geändert' USING ERRCODE = '40001';
    END IF;
  END IF;

  -- Nur die übergebenen Artikeländerungen anwenden
  FOR v_mat IN SELECT value FROM jsonb_array_elements(p_materials)
  LOOP
    IF jsonb_typeof(v_mat) IS DISTINCT FROM 'object'
       OR jsonb_typeof(v_mat -> 'id') IS DISTINCT FROM 'string'
       OR jsonb_typeof(v_mat -> 'name') IS DISTINCT FROM 'string'
       OR jsonb_typeof(v_mat -> 'unit') IS DISTINCT FROM 'string'
       OR jsonb_typeof(v_mat -> 'active') IS DISTINCT FROM 'boolean'
       OR jsonb_typeof(v_mat -> 'isNew') IS DISTINCT FROM 'boolean'
       OR (v_mat ->> 'id') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
      RAISE EXCEPTION 'Ungültiger Artikel' USING ERRCODE = '22023';
    END IF;

    v_id := (v_mat ->> 'id')::uuid;
    v_name := v_mat ->> 'name';
    v_unit := v_mat ->> 'unit';
    v_active := (v_mat ->> 'active')::boolean;
    v_is_new := (v_mat ->> 'isNew')::boolean;

    IF v_id = ANY (v_seen_ids) THEN
      RAISE EXCEPTION 'Artikel mehrfach übergeben' USING ERRCODE = '22023';
    END IF;
    v_seen_ids := v_seen_ids || v_id;

    IF NOT EXISTS (
      SELECT 1 FROM jsonb_array_elements(p_config -> 'items') i
      WHERE jsonb_typeof(i.value) = 'object'
        AND lower(i.value ->> 'materialId') = v_id::text
        AND i.value ->> 'name' = v_name
        AND i.value ->> 'unit' = v_unit
    ) THEN
      RAISE EXCEPTION 'Artikel stimmt nicht mit der Kennzahlen-Konfiguration überein' USING ERRCODE = '22023';
    END IF;

    IF v_is_new THEN
      IF NOT v_active THEN
        RAISE EXCEPTION 'Neue Artikel müssen aktiv sein' USING ERRCODE = '22023';
      END IF;
      IF v_name <> btrim(v_name) OR length(v_name) NOT BETWEEN 1 AND 120 OR v_name ~ '[[:cntrl:]]' THEN
        RAISE EXCEPTION 'Ungültiger Artikelname' USING ERRCODE = '22023';
      END IF;
      IF v_unit <> btrim(v_unit) OR length(v_unit) NOT BETWEEN 1 AND 35 OR v_unit ~ '[[:cntrl:]]' THEN
        RAISE EXCEPTION 'Ungültige Erfassungseinheit' USING ERRCODE = '22023';
      END IF;
      IF EXISTS (
        SELECT 1 FROM public.materials m
        WHERE m.company_id = p_company_id
          AND lower(btrim(m.name)) = lower(v_name)
          AND lower(btrim(m.unit)) = lower(v_unit)
      ) THEN
        RAISE EXCEPTION 'Artikel mit diesem Namen und dieser Einheit ist bereits vorhanden' USING ERRCODE = '23505';
      END IF;

      INSERT INTO public.materials (id, company_id, name, unit, active)
      VALUES (v_id, p_company_id, v_name, v_unit, true);
    ELSE
      UPDATE public.materials m
      SET active = v_active
      WHERE m.company_id = p_company_id AND m.id = v_id AND m.name = v_name;
      GET DIAGNOSTICS v_rows = ROW_COUNT;
      IF v_rows <> 1 THEN
        RAISE EXCEPTION 'Artikel wurde zwischenzeitlich geändert' USING ERRCODE = '40001';
      END IF;
    END IF;
  END LOOP;

  -- Konfiguration speichern (bestehender Trigger gleicht Einheiten ab)
  IF p_expected_updated_at IS NOT NULL THEN
    IF p_complete THEN
      UPDATE public.company_setup s
      SET metric_config = p_config, setup_completed = true, current_step = 3, completed_at = now()
      WHERE s.company_id = p_company_id
      RETURNING s.updated_at INTO v_result;
    ELSE
      UPDATE public.company_setup s
      SET metric_config = p_config
      WHERE s.company_id = p_company_id
      RETURNING s.updated_at INTO v_result;
    END IF;
  ELSE
    IF p_complete THEN
      INSERT INTO public.company_setup AS s (company_id, industry, metric_config, setup_completed, current_step, completed_at)
      VALUES (p_company_id, nullif(btrim(p_config ->> 'industry'), ''), p_config, true, 3, now())
      ON CONFLICT (company_id) DO NOTHING
      RETURNING s.updated_at INTO v_result;
    ELSE
      INSERT INTO public.company_setup AS s (company_id, industry, metric_config)
      VALUES (p_company_id, nullif(btrim(p_config ->> 'industry'), ''), p_config)
      ON CONFLICT (company_id) DO NOTHING
      RETURNING s.updated_at INTO v_result;
    END IF;
  END IF;

  IF v_result IS NULL THEN
    RAISE EXCEPTION 'Einstellungen wurden zwischenzeitlich geändert' USING ERRCODE = '40001';
  END IF;

  RETURN v_result;
END;
$function$;

REVOKE ALL ON FUNCTION public.tnc_save_metrics(uuid, timestamptz, jsonb, jsonb, boolean) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.tnc_save_metrics(uuid, timestamptz, jsonb, jsonb, boolean) FROM anon;
GRANT EXECUTE ON FUNCTION public.tnc_save_metrics(uuid, timestamptz, jsonb, jsonb, boolean) TO authenticated;