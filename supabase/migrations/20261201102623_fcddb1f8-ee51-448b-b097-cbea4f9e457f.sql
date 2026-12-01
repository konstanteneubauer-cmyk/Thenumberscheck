CREATE OR REPLACE FUNCTION public.tnc_protect_material_identity()
RETURNS trigger LANGUAGE plpgsql SET search_path TO '' AS $$
BEGIN
  IF NEW.id IS DISTINCT FROM OLD.id OR NEW.company_id IS DISTINCT FROM OLD.company_id THEN
    RAISE EXCEPTION 'Betriebsmittel-ID und Unternehmen sind unveränderlich';
  END IF;
  IF (NEW.name IS DISTINCT FROM OLD.name OR NEW.unit IS DISTINCT FROM OLD.unit OR NEW.created_at IS DISTINCT FROM OLD.created_at)
     AND current_user NOT IN ('postgres', 'service_role') THEN
    RAISE EXCEPTION 'Name und Einheit eines Betriebsmittels können nur vom Plattformservice korrigiert werden';
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.tnc_protect_material_identity() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER tnc_protect_material_identity BEFORE UPDATE ON public.materials
FOR EACH ROW EXECUTE FUNCTION public.tnc_protect_material_identity();