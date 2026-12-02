import { supabase } from "@/integrations/supabase/client";
import { readingSchema } from "@/lib/reader-workspace";

export async function loadReadingSites(companyId: string) {
  const [branches, materials] = await Promise.all([
    supabase
      .from("branches")
      .select("id,name,city")
      .eq("company_id", companyId)
      .order("name")
      .order("id"),
    supabase
      .from("materials")
      .select("id,name,unit")
      .eq("company_id", companyId)
      .eq("active", true)
      .order("name"),
  ]);
  if (branches.error || materials.error)
    throw new Error("Die Standortdaten konnten nicht geladen werden.");
  return { branches: branches.data, materials: materials.data };
}

export type HistoryCursor = { recorded_at: string; id: string };
const pageSize = 50;

export async function loadSiteReadings(branchId: string, before: HistoryCursor | null) {
  let query = supabase
    .from("readings")
    .select("id,reading_type,value,unit,recorded_at,note,materials(name)")
    .eq("branch_id", branchId)
    .order("recorded_at", { ascending: false })
    .order("id", { ascending: false })
    .limit(pageSize + 1);
  if (before) {
    query = query.or(
      `recorded_at.lt.${before.recorded_at},and(recorded_at.eq.${before.recorded_at},id.lt.${before.id})`,
    );
  }
  const { data, error } = await query;
  if (error) throw new Error("Der Verlauf konnte nicht geladen werden.");
  const readings = data
    .slice(0, pageSize)
    .map(({ materials, ...reading }) =>
      readingSchema.parse({ ...reading, material_name: materials?.name ?? null }),
    );
  const last = readings.at(-1);
  const next =
    last && data.length > pageSize ? { recorded_at: last.recorded_at, id: last.id } : null;
  return { readings, next };
}
