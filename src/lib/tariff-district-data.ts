import { supabase } from "@/integrations/supabase/client";
import type { Json } from "@/integrations/supabase/types";
import { readDistricts, sameDistrict, type TariffDistrict } from "./verivox-district";

export async function saveTariffDistrict(
  company: string,
  site: string,
  next: TariffDistrict,
  expected?: TariffDistrict,
) {
  const fail = "Der Ortsteil konnte nicht gespeichert werden. Bitte erneut versuchen.";
  const conflict =
    "Die Standorteinstellungen wurden inzwischen geändert. Bitte die Auswahl prüfen und erneut speichern.";
  const { data, error } = await supabase
    .from("company_setup")
    .select("metric_config,updated_at")
    .eq("company_id", company)
    .eq("setup_completed", true)
    .single();
  const config = data?.metric_config;
  if (error || !data?.updated_at || !config || typeof config !== "object" || Array.isArray(config))
    throw new Error(fail);
  const districts = readDistricts(config["tariffDistricts"]);
  if (sameDistrict(districts[site], next)) return;
  if (!sameDistrict(districts[site], expected)) throw new Error(conflict);
  const raw = config["tariffDistricts"];
  const others = raw && typeof raw === "object" && !Array.isArray(raw) ? raw : {};
  const updated: Json = { ...config, tariffDistricts: { ...others, [site]: next } };
  const write = await supabase
    .from("company_setup")
    .update({ metric_config: updated })
    .eq("company_id", company)
    .eq("updated_at", data.updated_at)
    .select("updated_at")
    .maybeSingle();
  if (write.error) throw new Error(fail);
  if (!write.data) throw new Error(conflict);
}
