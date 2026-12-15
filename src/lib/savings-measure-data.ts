import { firstHistoryMonth } from "./history-window";
import { supabase } from "@/integrations/supabase/client";

async function pages<T>(read: (from: number, to: number) => PromiseLike<{data: T[] | null; error: unknown}>) {
  const rows: T[] = [];
  for (let from = 0; ; from += 500) {
    const { data, error } = await read(from, from + 499);
    if (error || !data) throw new Error("Daten konnten nicht geladen werden.");
    rows.push(...data);
    if (data.length < 500) return rows;
  }
}

export async function loadMeasures(company: string, current: string) {
  const [sites, purchases, plans, quotes, closures] = await Promise.all([
    pages((a,b) => supabase.from("branches").select("id,name").eq("company_id",company).order("id").range(a,b)),
    pages((a, b) =>
      supabase
        .from("purchases")
        .select("*")
        .eq("company_id", company)
        .gte("purchased_on", firstHistoryMonth(current) + "-01")
        .order("created_at", { ascending: false })
        .order("id")
        .range(a, b),
    ),
    pages((a,b) => supabase.from("order_plans").select("*").eq("company_id",company).eq("status","offen").order("id").range(a,b)),
    pages((a,b) => supabase.from("supplier_shipping_quotes").select("*").eq("company_id",company).order("id").range(a,b)),
    pages((a,b) => supabase.from("closure_periods").select("*,closed:readings!closed_reading_id(id,branch_id,recorded_at,reading_type,value,unit),reopened:readings!reopened_reading_id(id,branch_id,recorded_at,reading_type,value,unit)").eq("company_id",company).order("created_at",{ascending:false}).order("id").range(a,b)),
  ]);
  return {sites,purchases,plans,quotes,closures};
}

export const meterHistory = (site: string, type: string) => pages((a,b) =>
  supabase.from("readings").select("id,recorded_at,value,unit").eq("branch_id",site).eq("reading_type",type)
    .order("recorded_at",{ascending:false}).order("id").range(a,b));

export type MeasureData = Awaited<ReturnType<typeof loadMeasures>>;
