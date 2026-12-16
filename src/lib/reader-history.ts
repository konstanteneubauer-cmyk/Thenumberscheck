import { supabase } from "@/integrations/supabase/client";
import { historyStartIso } from "@/lib/history-window";
import { readingSchema, type ReaderWorkspace } from "@/lib/reader-workspace";

// Keep the frequently refreshed reader workspace small. Its first 200 rows
// are sorted by recorded_at DESC and id ASC, including tied stock counts.
export const pageSize = 200;
export type Cursor = Pick<ReaderWorkspace["readings"][number], "recorded_at" | "id">;

export async function fetchOlderReadings(
  branchId: string,
  current: string,
  cursor: Cursor,
  signal: AbortSignal,
) {
  const { data, error } = await supabase
    .from("readings")
    .select("id,branch_id,reading_type,recorded_at,value,unit,note,photo_path,materials(name)")
    .eq("branch_id", branchId)
    .gte("recorded_at", historyStartIso(current))
    .or(
      `recorded_at.lt.${cursor.recorded_at},and(recorded_at.eq.${cursor.recorded_at},id.gt.${cursor.id})`,
    )
    .order("recorded_at", { ascending: false })
    .order("id", { ascending: true })
    .limit(pageSize + 1)
    .abortSignal(signal);
  if (error) throw error;
  const rows = data.slice(0, pageSize).map(({ branch_id, materials, ...reading }) => {
    if (branch_id !== branchId) throw new Error("Standortzuordnung prüfen.");
    return readingSchema.parse({ ...reading, material_name: materials?.name ?? null });
  });
  const last = rows.at(-1);
  return {
    rows,
    next:
      last && data.length > pageSize ? { id: last.id, recorded_at: last.recorded_at } : undefined,
  };
}
