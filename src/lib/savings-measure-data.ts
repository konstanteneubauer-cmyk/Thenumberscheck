import { firstHistoryMonth } from "./history-window";
import { readingInstant } from "./reading-time";
import { supabase } from "@/integrations/supabase/client";

const pageSize = 500;
type Page<T> = PromiseLike<{ data: T[] | null; error: unknown }>;

// Seek by immutable UUID, as in loadReadingRange. Offsets can count an order
// twice after an insert, or skip its successor when a plan is completed.
async function pages<T extends { id: string }>(
  read: () => Page<T> & { gt(column: "id", after: string): Page<T> },
) {
  const rows: T[] = [];
  let after = "";
  for (;;) {
    const query = read();
    const { data, error } = await (after ? query.gt("id", after) : query);
    if (error || !data) throw new Error("Daten konnten nicht geladen werden.");
    for (const row of data) {
      if (row.id <= after) throw new Error("Daten wurden geändert. Bitte erneut laden.");
      rows.push(row);
      after = row.id;
    }
    if (data.length < pageSize) return rows;
  }
}

export async function loadMeasures(company: string, current: string) {
  const [sites, purchases, plans, quotes, closures] = await Promise.all([
    pages(() =>
      supabase
        .from("branches")
        .select("id,name")
        .eq("company_id", company)
        .order("id")
        .limit(pageSize),
    ),
    pages(() =>
      supabase
        .from("purchases")
        .select("*")
        .eq("company_id", company)
        .gte("purchased_on", firstHistoryMonth(current) + "-01")
        .order("id")
        .limit(pageSize),
    ),
    pages(() =>
      supabase
        .from("order_plans")
        .select("*")
        .eq("company_id", company)
        .eq("status", "offen")
        .order("id")
        .limit(pageSize),
    ),
    pages(() =>
      supabase
        .from("supplier_shipping_quotes")
        .select("*")
        .eq("company_id", company)
        .order("id")
        .limit(pageSize),
    ),
    pages(() =>
      supabase
        .from("closure_periods")
        .select(
          "*,closed:readings!closed_reading_id(id,branch_id,recorded_at,reading_type,value,unit),reopened:readings!reopened_reading_id(id,branch_id,recorded_at,reading_type,value,unit)",
        )
        .eq("company_id", company)
        .order("id")
        .limit(pageSize),
    ),
  ]);
  // Keep the display order, using the stable ID order to break timestamp ties.
  const newestFirst = (a: { created_at: string }, b: { created_at: string }) =>
    readingInstant(b.created_at) - readingInstant(a.created_at);
  purchases.sort(newestFirst);
  closures.sort(newestFirst);
  return { sites, purchases, plans, quotes, closures };
}

export async function meterHistory(site: string, type: string) {
  const rows = await pages(() =>
    supabase
      .from("readings")
      .select("id,recorded_at,value,unit")
      .eq("branch_id", site)
      .eq("reading_type", type)
      .order("id")
      .limit(pageSize),
  );
  return rows.sort((a, b) => readingInstant(b.recorded_at) - readingInstant(a.recorded_at));
}

export type MeasureData = Awaited<ReturnType<typeof loadMeasures>>;
