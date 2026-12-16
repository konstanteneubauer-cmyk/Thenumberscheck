import { supabase } from "@/integrations/supabase/client";
import {
  loadCompanySetup,
  resolveInitialCompanySetup,
  type CompanySetupState,
  type DbCompanySetupRow,
  type DbBranchRow,
  type DbMaterialRow,
} from "./company-setup";
import type { QueryFunctionContext } from "@tanstack/react-query";
import type { FrozenMonth } from "./month-archive";
import { currentHistoryMonth, firstHistoryMonth } from "./history-window";
import { comparisonRegions } from "./regional-comparison";
import type { SavingsReading } from "./savings-overview";
import {
  capacityBasis,
  materialBasis,
  type ComparisonMetric,
  type Sample,
} from "./site-comparison";
import { savingsDay, savingsMonthWindow } from "./savings";

type ArchivedPeriod = {
  company_id: string;
  month: string;
  version: number;
  legacy: boolean;
  setup: DbCompanySetupRow | null;
  materials: DbMaterialRow[];
  branches: DbBranchRow[];
  readings: SavingsReading[];
};

type ArchiveResponse = { current: string; bridgeFrom: string; months: ArchivedPeriod[] };

export function archiveSettings(
  companyId: string,
  companyName: string,
  raw: ArchiveResponse,
  current: string,
) {
  const invalid = new Error("Monatsabschluss konnte nicht geprüft werden. Bitte aktualisieren.");
  if (
    !raw ||
    raw.current !== current ||
    !Array.isArray(raw.months) ||
    !/^\d{4}-\d{2}$/.test(raw.bridgeFrom)
  )
    throw invalid;
  const closedMonths: Record<string, FrozenMonth> = {};
  for (const row of raw.months) {
    if (
      row.version !== 1 ||
      row.company_id !== companyId ||
      !/^\d{4}-\d{2}$/.test(row.month) ||
      row.month >= current ||
      closedMonths[row.month] ||
      (row.setup && row.setup.company_id !== companyId) ||
      !Array.isArray(row.readings) ||
      !Array.isArray(row.branches) ||
      !Array.isArray(row.materials) ||
      row.branches.some((b) => b.company_id !== companyId) ||
      row.materials.some((a) => a.company_id !== companyId)
    )
      throw invalid;
    const siteIds = new Set(row.branches.map((b) => b.id));
    const boundary = savingsMonthWindow(row.month).to;
    for (const r of row.readings) {
      if (!siteIds.has(r.branch_id) || !Number.isFinite(r.value)) throw invalid;
      const day = savingsDay(new Date(r.recorded_at));
      if (day >= boundary && !(row.legacy && day === boundary && !r.material_id)) throw invalid;
    }
    const archived = resolveInitialCompanySetup(
      { id: companyId, name: companyName },
      row.setup,
      row.branches,
      row.materials,
    );
    closedMonths[row.month] = {
      settings: comparisonSettings(archived, raw.bridgeFrom),
      readings: row.readings,
    };
  }
  return { currentMonth: current, closedMonths, bridgeFrom: raw.bridgeFrom };
}

async function fetchArchive(companyId: string, companyName: string, current: string) {
  // Generated Supabase types predate this RPC. Validate its tenant, version
  // and date boundary before any historical rows reach a report.
  const call = supabase.rpc.bind(supabase) as unknown as (
    name: "tnc_month_archive",
    args: { p_company_id: string },
  ) => PromiseLike<{ data: ArchiveResponse; error: unknown }>;
  const { data, error } = await call("tnc_month_archive", { p_company_id: companyId });
  if (error) throw error;
  return archiveSettings(companyId, companyName, data, current);
}

export async function loadComparisonSettings(
  companyId: string,
  companyName: string,
  context?: Pick<QueryFunctionContext, "client" | "queryKey">,
) {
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
  const first = earliest.data[0]?.recorded_at;
  const firstMonth = first ? savingsDay(new Date(first)).slice(0, 7) : null;
  const current = currentHistoryMonth();
  const archive = () => fetchArchive(companyId, companyName, current);
  // Archive rows are immutable. Reuse them only within the authenticated
  // user's query cache, scoped by company and Berlin calendar month.
  const history =
    firstMonth && firstMonth < current
      ? await (context
          ? context.client.fetchQuery({
              queryKey: ["closed-months", context.queryKey[1], companyId, current],
              queryFn: archive,
              staleTime: Infinity,
            })
          : archive())
      : {
          currentMonth: current,
          closedMonths: {} as Record<string, FrozenMonth>,
          bridgeFrom: current,
        };
  // A missing archive is not permission to reprice an old period.
  if (firstMonth && firstMonth < current) {
    const floor = firstHistoryMonth(current);
    for (
      let m = firstMonth < floor ? floor : firstMonth;
      m < current;
      m = savingsMonthWindow(m).to.slice(0, 7)
    ) {
      if (!history.closedMonths[m]) throw new Error("Monatsabschluss fehlt. Bitte aktualisieren.");
    }
  }
  return { ...comparisonSettings(setup, history.bridgeFrom), ...history, earliest: firstMonth };
}

function comparisonSettings(setup: CompanySetupState, carryFrom: string) {
  const capacity = capacityBasis(setup.industry, setup.otherCapacityLabel);
  const metrics: ComparisonMetric[] = [
    { id: "strom", carryFrom, label: "Strom", unit: "kWh", basis: { key: "area", label: "m²" } },
    { id: "wasser", carryFrom, label: "Wasser", unit: "Liter", basis: capacity },
  ];
  for (const item of setup.metrics?.items ?? []) {
    if (item.materialId && !metrics.some((m) => m.id === item.materialId))
      metrics.push({
        id: item.materialId,
        label: item.name,
        unit: item.unit,
        basis: materialBasis(item.name, capacity),
        ...(item.tariff && { tariff: item.tariff }),
        ...(item.pastPrices && { pastPrices: item.pastPrices }),
      });
  }
  // Historical comparisons keep retired articles. Only active ones are due each week.
  const activeIds = new Set(
    setup.metrics?.items
      .filter((item) => item.active && setup.metrics?.groups[item.group] && item.materialId)
      .map((item) => item.materialId),
  );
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
