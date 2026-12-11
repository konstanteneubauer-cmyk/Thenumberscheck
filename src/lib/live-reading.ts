import { supabase } from "@/integrations/supabase/client";
import type { ReadingType } from "./reader-workspace";

export async function latestReceived(branches: string[], type?: ReadingType, materialId?: string | null) {
  if (!branches.length || (type === "betriebsmittel" && !materialId)) return null;
  let query = supabase.from("readings").select("id,branch_id,reading_type,value,unit,recorded_at")
    .in("branch_id", branches);
  if (type) query = query.eq("reading_type", type);
  if (materialId) query = query.eq("material_id", materialId);
  const { data, error } = await query.order("created_at", { ascending: false, nullsFirst: false })
    .order("id", { ascending: false }).limit(1).maybeSingle();
  if (error) throw error;
  return data;
}

export async function recentReceived(branches: string[]) {
  if (!branches.length) return [];
  const { data, error } = await supabase.from("readings")
    .select("id,branch_id,reading_type,value,unit,recorded_at,materials(name)")
    .in("branch_id", branches)
    .order("created_at", { ascending: false, nullsFirst: false })
    .order("id", { ascending: false }).limit(5);
  if (error) throw error;
  return data;
}

// Concurrent submissions based on the same entry compete for the same primary key.
export async function nextReadingId(branch: string, type: ReadingType, material: string | null, previous: string | null) {
  const bytes = new Uint8Array(await crypto.subtle.digest("SHA-256",
    new TextEncoder().encode(JSON.stringify([branch, type, material, previous]))));
  bytes[6] = (bytes[6]! & 15) | 128;
  bytes[8] = (bytes[8]! & 63) | 128;
  const hex = Array.from(bytes.slice(0, 16), b => b.toString(16).padStart(2, "0")).join("");
  return [hex.slice(0,8),hex.slice(8,12),hex.slice(12,16),hex.slice(16,20),hex.slice(20)].join("-");
}
