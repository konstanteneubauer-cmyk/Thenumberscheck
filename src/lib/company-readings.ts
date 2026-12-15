import { supabase } from "@/integrations/supabase/client";
import { occupiedTime, uncertainResponse } from "./reading-write";
import { readingSchema, type ReadingType } from "@/lib/reader-workspace";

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
const pageSize = 500;

export async function loadSiteReadings(
  branchId: string,
  before: HistoryCursor | null,
  type: ReadingType,
) {
  let query = supabase
    .from("readings")
    .select("id,reading_type,value,unit,recorded_at,note,material_id,photo_path,materials(name)")
    .eq("branch_id", branchId)
    .eq("reading_type", type)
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
  const readings = data.slice(0, pageSize).map(({ materials, ...reading }) => ({
    ...readingSchema.parse({ ...reading, material_name: materials?.name ?? null }),
    material_id: reading.material_id,
    photo_path: reading.photo_path,
  }));
  const last = readings.at(-1);
  const next =
    last && data.length > pageSize ? { recorded_at: last.recorded_at, id: last.id } : null;
  return { readings, next };
}

export type SiteReading = Awaited<ReturnType<typeof loadSiteReadings>>["readings"][number];

type Change = { value: number; recordedAt: string; note: string | null } | null;

export class UnconfirmedChange extends Error {
  constructor(readonly verify: () => Promise<void>) {
    super("Bestätigung fehlt. Bitte nach Wiederherstellung der Verbindung die Änderung prüfen.");
  }
}

async function verifyChange(branch: string, original: SiteReading, update: Change) {
  const unknown = () => new UnconfirmedChange(() => verifyChange(branch, original, update));
  const read = async () =>
    supabase
      .from("readings")
      .select("id,branch_id,reading_type,material_id,value,unit,recorded_at,note")
      .eq("branch_id", branch)
      .eq("id", original.id)
      .maybeSingle();
  const response = await read().catch(() => null);
  if (!response || response.error) throw unknown();
  const row = response.data;
  if (!row && !update) {
    // An empty result can also indicate lost access. Require the site to be
    // readable before treating absence as confirmation of a deletion.
    const site = async () => supabase.from("branches").select("id").eq("id", branch);
    const result = await site().catch(() => null);
    if (!result || result.error || !result.data?.some((s) => s.id === branch)) throw unknown();
    return;
  }
  if (
    row &&
    update &&
    row.id === original.id &&
    row.branch_id === branch &&
    row.reading_type === original.reading_type &&
    row.unit === original.unit &&
    row.material_id === original.material_id &&
    Number(row.value) === update.value &&
    Date.parse(row.recorded_at) === Date.parse(update.recordedAt) &&
    row.note === update.note
  )
    return;
  throw new Error("Die Änderung ist im Verlauf nicht bestätigt. Bitte den aktuellen Stand prüfen.");
}

export async function manageReading(branch: string, original: SiteReading, update: Change) {
  const args = {
    p_id: original.id,
    p_branch: branch,
    p_old_value: Number(original.value),
    p_old_recorded_at: original.recorded_at,
    p_old_note: original.note ?? "",
    p_delete: update === null,
    p_value: update?.value ?? Number(original.value),
    p_recorded_at: update?.recordedAt ?? original.recorded_at,
    p_note: update?.note ?? "",
  };
  const write = async () => supabase.rpc("tnc_manage_reading", args);
  const response = await write().catch(() => null);
  if (
    !response ||
    (response.error ? uncertainResponse(response.status) : typeof response.data !== "boolean")
  ) {
    await verifyChange(branch, original, update);
    return;
  }
  const { data, error } = response;
  if (error?.code === "23505") throw new Error(occupiedTime);
  if (error)
    throw new Error(
      error.code === "22023"
        ? error.message
        : "Änderung nicht gespeichert. Bitte Zugriffsrechte prüfen.",
    );
  if (!data)
    throw new Error(
      "Die Ablesung wurde inzwischen geändert oder gelöscht. Bitte den Verlauf neu öffnen.",
    );
}

export async function readingPhoto(path: string) {
  const { data, error } = await supabase.storage
    .from("tnc-reading-photos")
    .createSignedUrl(path, 300);
  if (error) throw error;
  return data.signedUrl;
}
