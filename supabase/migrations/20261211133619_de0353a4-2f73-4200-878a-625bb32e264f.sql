CREATE OR REPLACE FUNCTION public.tnc_manage_reading(
  p_id uuid, p_branch uuid, p_old_value numeric, p_old_recorded_at timestamptz, p_old_note text,
  p_delete boolean, p_value numeric, p_recorded_at timestamptz, p_note text)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_company uuid;
  v_r public.readings%ROWTYPE;
  v_unit text;
  v_note text;
  v_count integer;
BEGIN
  IF v_uid IS NULL THEN RAISE EXCEPTION 'Anmeldung erforderlich' USING ERRCODE = '42501'; END IF;
  IF p_id IS NULL OR p_branch IS NULL OR p_delete IS NULL THEN
    RAISE EXCEPTION 'Ungültige Anfrage' USING ERRCODE = '22023';
  END IF;

  SELECT b.company_id INTO v_company FROM public.branches b WHERE b.id = p_branch;
  IF v_company IS NULL OR NOT EXISTS (
    SELECT 1 FROM public.company_members cm
    WHERE cm.company_id = v_company AND cm.user_id = v_uid AND cm.role = 'leitung') THEN
    RAISE EXCEPTION 'Keine Berechtigung' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_r FROM public.readings WHERE id = p_id AND branch_id = p_branch FOR UPDATE;
  IF NOT FOUND THEN RETURN false; END IF;

  -- Konflikterkennung: alte Werte müssen exakt übereinstimmen
  IF v_r.value IS DISTINCT FROM p_old_value
     OR v_r.recorded_at IS DISTINCT FROM p_old_recorded_at
     OR coalesce(v_r.note, '') IS DISTINCT FROM coalesce(p_old_note, '') THEN
    RETURN false;
  END IF;

  IF EXISTS (SELECT 1 FROM public.closure_periods c
             WHERE c.closed_reading_id = p_id OR c.reopened_reading_id = p_id) THEN
    RAISE EXCEPTION 'Ablesung wird von einer Schließzeit verwendet' USING ERRCODE = '22023';
  END IF;

  IF p_delete THEN
    DELETE FROM public.readings WHERE id = p_id AND branch_id = p_branch
      AND value = p_old_value AND recorded_at = p_old_recorded_at;
    GET DIAGNOSTICS v_count = ROW_COUNT;
    RETURN v_count = 1;
  END IF;

  IF p_value IS NULL OR p_value < 0 OR p_value > 1000000000 THEN
    RAISE EXCEPTION 'Bitte einen gültigen Zählerstand zwischen 0 und 1.000.000.000 eingeben.' USING ERRCODE = '22023';
  END IF;
  IF p_recorded_at IS NULL OR p_recorded_at = 'infinity'::timestamptz OR p_recorded_at = '-infinity'::timestamptz THEN
    RAISE EXCEPTION 'Bitte Datum und Uhrzeit der Ablesung angeben.' USING ERRCODE = '22023';
  END IF;
  IF p_recorded_at > now() + interval '5 minutes' THEN
    RAISE EXCEPTION 'Der Ablesezeitpunkt darf nicht in der Zukunft liegen.' USING ERRCODE = '22023';
  END IF;
  v_note := nullif(trim(coalesce(p_note, '')), '');
  IF v_note IS NOT NULL AND length(v_note) > 2000 THEN
    RAISE EXCEPTION 'Die Notiz darf höchstens 2.000 Zeichen enthalten.' USING ERRCODE = '22023';
  END IF;
  IF v_r.reading_type = 'betriebsmittel' THEN
    SELECT m.unit INTO v_unit FROM public.materials m
      WHERE m.id = v_r.material_id AND m.company_id = v_company;
    IF v_unit IS NULL THEN RAISE EXCEPTION 'Betriebsmittel ungültig' USING ERRCODE = '22023'; END IF;
    IF v_unit NOT IN ('Liter', 'kg') AND p_value <> trunc(p_value) THEN
      RAISE EXCEPTION 'Für dieses Betriebsmittel sind nur ganze Mengen erlaubt.' USING ERRCODE = '22023';
    END IF;
  END IF;

  UPDATE public.readings
     SET value = p_value, recorded_at = p_recorded_at, note = v_note
   WHERE id = p_id AND branch_id = p_branch
     AND value = p_old_value AND recorded_at = p_old_recorded_at;
  GET DIAGNOSTICS v_count = ROW_COUNT;
  RETURN v_count = 1;
END;
$$;

REVOKE ALL ON FUNCTION public.tnc_manage_reading(uuid, uuid, numeric, timestamptz, text, boolean, numeric, timestamptz, text) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.tnc_manage_reading(uuid, uuid, numeric, timestamptz, text, boolean, numeric, timestamptz, text) TO authenticated, service_role;