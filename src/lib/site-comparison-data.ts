import { supabase } from "@/integrations/supabase/client";
import { loadCompanySetup } from "./company-setup";
import { comparisonRegions } from "./regional-comparison";
import type { SavingsReading } from "./savings-overview";
import { capacityBasis, materialBasis, type ComparisonMetric, type Sample } from "./site-comparison";
import { savingsDay, savingsMonthWindow } from "./savings";

export async function loadComparisonSettings(companyId: string, companyName: string) {
  const [setup, earliest] = await Promise.all([
    loadCompanySetup(companyId, companyName),
    supabase
      .from("readings")
      .select("recorded_at,branches!inner(company_id)")
      .eq("branches.company_id", companyId)
      .order("recorded_at")
      .limit(1),
  ]);
  if (earliest.error) throw earliest.error;
  const capacity = capacityBasis(setup.industry, setup.otherCapacityLabel);
  const metrics: ComparisonMetric[] = [
    { id: "strom", label: "Strom", unit: "kWh", basis: { key: "area", label: "m²" } },
    { id: "wasser", label: "Wasser", unit: "Liter", basis: capacity },
  ];
  for (const item of setup.metrics?.items ?? []) {
    if (item.materialId && !metrics.some((m) => m.id === item.materialId))
      metrics.push({ id: item.materialId, label: item.name, unit: item.unit, basis: materialBasis(item.name, capacity), ...(item.tariff && { tariff: item.tariff }), ...(item.pastPrices && { pastPrices: item.pastPrices }) });
  }
  // Historical comparisons keep retired articles. Only active ones are due each week.
  const activeIds = new Set(
    setup.metrics?.items
      .filter((item) => item.active && setup.metrics?.groups[item.group] && item.materialId)
      .map((item) => item.materialId),
  );
  const first = earliest.data[0]?.recorded_at;
  const sites = setup.branches.filter((site) => site.persisted);
  return {
    readingPlan: {
      weekday: setup.metrics?.readingWeekday ?? 1,
      strom: setup.metrics?.groups.strom ?? true,
      wasser: setup.metrics?.groups.wasser ?? true,
      materials: metrics.filter((metric) => activeIds.has(metric.id)),
    },
    prices: setup.metrics?.prices,
    sites,
    regions: comparisonRegions(setup.regions, sites),
    metrics,
    earliest: first ? savingsDay(new Date(first)).slice(0, 7) : null,
  };
}

export async function loadComparisonReadings(
  companyId: string,
  month: string,
  metricId: string,
  signal: AbortSignal,
  includeEarlier = false,
) {
  const { queryFrom, queryUntil } = savingsMonthWindow(month);
  const isMeter = metricId === "strom" || metricId === "wasser";
  const points: Sample[] = [];
  let after = "";
  for (;;) {
    let query = supabase
      .from("readings")
      .select("id,branch_id,value,unit,recorded_at,branches!inner(company_id)")
      .eq("branches.company_id", companyId)
      .eq("reading_type", isMeter ? metricId : "betriebsmittel")
      .lt("recorded_at", queryUntil)
      .order("id")
      .limit(500);
    // Only the oldest meter request includes earlier readings for plausibility checks.
    if (!isMeter || !includeEarlier) query = query.gte("recorded_at", queryFrom);
    if (!isMeter) query = query.eq("material_id", metricId);
    if (after) query = query.gt("id", after);
    const { data, error } = await query.abortSignal(signal);
    if (error) throw error;
    points.push(...data);
    if (data.length < 500) {
      const today = savingsDay(new Date());
      return points.filter((p) => savingsDay(new Date(p.recorded_at)) <= today);
    }
    after = data[data.length - 1]!.id;
  }
}

export async function loadReadingRange(
  company: string,
  from: string,
  to: string,
  signal: AbortSignal,
) {
  const readings: SavingsReading[] = [];
  let after = "";
  const start = savingsMonthWindow(from).queryFrom;
  const end = savingsMonthWindow(to).queryUntil;
  for (;;) {
    let query = supabase
      .from("readings")
      .select(
        "id,branch_id,recorded_at,reading_type,material_id,value,unit,branches!inner(company_id)",
      )
      .eq("branches.company_id", company)
      // Historical meter readings also validate the opening after a skipped month.
      // Keep stock history bounded to the selected analysis and warning window.
      .or(`recorded_at.gte.${start},reading_type.in.(strom,wasser)`)
      .lt("recorded_at", end)
      .order("id")
      .limit(500);
    if (after) query = query.gt("id", after);
    const { data, error } = await query.abortSignal(signal);
    if (error) throw error;
    readings.push(...data);
    if (data.length < 500) return readings;
    after = data[data.length - 1]!.id;
  }
}
