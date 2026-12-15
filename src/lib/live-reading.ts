import { supabase } from "@/integrations/supabase/client";
import { currentHistoryMonth, historyStartIso } from "./history-window";
import type { ReadingType } from "./reader-workspace";

export async function latestReceived(
  branches: string[],
  type?: ReadingType,
  materialId?: string | null,
) {
  if (!branches.length || (type === "betriebsmittel" && !materialId)) return null;
  let query = supabase
    .from("readings")
    .select("id,branch_id,reading_type,value,unit,recorded_at")
    .in("branch_id", branches);
  if (type) query = query.eq("reading_type", type);
  if (materialId) query = query.eq("material_id", materialId);
  const { data, error } = await query
    .order("created_at", { ascending: false, nullsFirst: false })
    .order("id", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (error) throw error;
  return data;
}

export async function recentReceived(branches: string[]) {
  if (!branches.length) return [];
  const { data, error } = await supabase
    .from("readings")
    .select("id,branch_id,reading_type,value,unit,recorded_at,materials(name)")
    .in("branch_id", branches)
    .gte("recorded_at", historyStartIso(currentHistoryMonth()))
    .order("created_at", { ascending: false, nullsFirst: false })
    .order("id", { ascending: false })
    .limit(5);
  if (error) throw error;
  return data;
}

// Concurrent submissions based on the same entry compete for the same primary key.
export async function nextReadingId(
  branch: string,
  type: ReadingType,
  material: string | null,
  previous: string | null,
) {
  const input = new TextEncoder().encode(JSON.stringify([branch, type, material, previous]));
  const digest = await crypto.subtle.digest("SHA-256", input);
  // Keep the existing UUID version and variant bits in the first 16 bytes.
  const bytes = new Uint8Array(digest, 0, 16);
  const hex = Array.from(bytes, (byte, index) => {
    if (index === 6) byte = (byte & 0x0f) | 0x80;
    if (index === 8) byte = (byte & 0x3f) | 0x80;
    return byte.toString(16).padStart(2, "0");
  }).join("");
  return [
    hex.slice(0, 8),
    hex.slice(8, 12),
    hex.slice(12, 16),
    hex.slice(16, 20),
    hex.slice(20),
  ].join("-");
}
