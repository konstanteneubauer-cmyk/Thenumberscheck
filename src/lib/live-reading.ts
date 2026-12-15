import { supabase } from "@/integrations/supabase/client";
import { currentHistoryMonth, historyStartIso } from "./history-window";
import type { ReadingType } from "./reader-workspace";

export async function latestReceived(
  branches: string[],
  type?: ReadingType,
  materialId?: string | null,
  bound?: { atOrBefore: string } | { after: string },
) {
  if (!branches.length || (type === "betriebsmittel" && !materialId)) return null;
  let query = supabase
    .from("readings")
    .select("id,branch_id,reading_type,value,unit,recorded_at")
    .in("branch_id", branches);
  if (type) query = query.eq("reading_type", type);
  if (materialId) query = query.eq("material_id", materialId);
  const ascending = Boolean(bound && "after" in bound);
  if (bound) {
    query =
      "after" in bound
        ? query.gt("recorded_at", bound.after)
        : query.lte("recorded_at", bound.atOrBefore);
  }
  const { data, error } = await query
    .order("recorded_at", { ascending, nullsFirst: false })
    .order("id", { ascending })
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
