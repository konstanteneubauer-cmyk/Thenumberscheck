import {
  cleaningIndustry,
  cleaningSite,
  recordsAtSite,
  storedCleaningSite,
} from "./cleaning-sites";
import { readingMillis } from "./reading-time";
import { supabase } from "@/integrations/supabase/client";
import {
  loadCompanySetup,
  parseCapacityCounts,
  resolveInitialCompanySetup,
  type CompanySetupState,
  type DbCompanySetupRow,
  type DbBranchRow,
  type DbMaterialRow,
} from "./company-setup";
import type { QueryFunctionContext } from "@tanstack/react-query";
import { openingSitesFor, type FrozenMonth } from "./month-archive";
import { currentHistoryMonth, firstHistoryMonth } from "./history-window";
import { comparisonRegions } from "./regional-comparison";
import type { SavingsReading } from "./savings-overview";
import {
  capacityBasis,
  materialBasis,
  monthDay,
  type ComparisonSite,
  type WarningSeed,
  type ComparisonMetric,
  type Sample,
} from "./site-comparison";
import { savingsDay, savingsMonthWindow } from "./savings";

type ArchivedPeriod = {
  company_id: string;
  month: string;
  version: number;
  legacy: boolean;
  initialRates?: (Baseline & { hasLast: boolean })[];
  setup: DbCompanySetupRow | null;
  materials: DbMaterialRow[];
  branches: DbBranchRow[];
  readings: SavingsReading[];
};

type Baseline = WarningSeed & Pick<SavingsReading, "branch_id" | "material_id" | "reading_type">;
type OpeningSite = Pick<DbBranchRow, "id" | "area_sqm" | "capacity_counts">;
type ArchiveResponse = {
  current: string;
  bridgeFrom: string;
  months: ArchivedPeriod[];
  compact?: boolean;
  seed?: Baseline[];
  checks?: Omit<SavingsReading, "id">[];
  industry?: string;
  regional?: OpeningSite[];
  openingSites?: OpeningSite[];
};

type PreviousSites = {
  sites: ComparisonSite[];
  regional: ComparisonSite[];
  capacity: string;
};
function previousSites(settings: FrozenMonth["settings"] | undefined): PreviousSites | undefined {
  if (!settings) return;
  return {
    sites: settings.sites,
    regional: settings.regions.flatMap((region) => region.sites),
    capacity: settings.metrics.find((m) => m.id === "wasser")!.basis.key,
  };
}

function openingSite(branch: OpeningSite, cleaning: boolean): ComparisonSite {
  return {
    id: branch.id,
    name: "",
    ...(cleaning && { cleaningSite: cleaningSite(storedCleaningSite(branch.capacity_counts)) }),
    area: String(branch.area_sqm ?? ""),
    counts: parseCapacityCounts(branch.capacity_counts),
  };
}

// A move between regions or a temporarily closed dining room must not
// change which checkpoints already contributed to a previous month.
function bindHistory(
  settings: FrozenMonth["settings"],
  previous: PreviousSites | undefined,
  seeds: Map<string, NonNullable<ComparisonMetric["historySeed"]>>,
) {
  for (const metric of settings.metrics) {
    const seed = seeds.get(metric.id);
    if (seed) metric.historySeed = seed;
    if (previous) metric.openingSites = openingSitesFor(metric, previous.sites, previous.capacity);
    if (previous?.regional.length && (metric.id === "strom" || metric.id === "wasser"))
      metric.regionalOpeningSites = openingSitesFor(metric, previous.regional, previous.capacity);
  }
}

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
  const seeds = new Map<string, NonNullable<ComparisonMetric["historySeed"]>>();
  const floor = firstHistoryMonth(current);
  const history: SavingsReading[] = [];
  if (raw.compact) {
    const sites = new Set(raw.months.flatMap((m) => m.branches.map((b) => b.id)));
    for (const entry of raw.seed ?? []) {
      const { branch_id, material_id, reading_type, last } = entry;
      if (!sites.has(branch_id)) continue;
      const id = material_id ?? reading_type;
      const seed = seeds.get(id) ?? { floor, series: {} as Record<string, WarningSeed> };
      seed.series[branch_id] = entry;
      seeds.set(id, seed);
      if (last)
        history.push({
          ...last,
          id: "opening:" + id + ":" + branch_id,
          branch_id,
          material_id,
          reading_type,
        });
    }
    for (const check of raw.checks ?? []) {
      if (sites.has(check.branch_id)) history.push({ ...check, id: "check:" + history.length });
    }
    if (
      history.some(
        (p) =>
          !Number.isFinite(p.value) ||
          !Number.isFinite(readingMillis(p.recorded_at)) ||
          savingsDay(new Date(p.recorded_at)).slice(0, 7) >= floor,
      )
    )
      throw invalid;
  }
  for (const row of [...raw.months].sort((a, b) => a.month.localeCompare(b.month))) {
    if (
      row.version !== (raw.compact ? 2 : 1) ||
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
      if (raw.compact && day.slice(0, 7) < row.month) throw invalid;
      if (day >= boundary && !(row.legacy && day === boundary && !r.material_id)) throw invalid;
    }
    const archived = resolveInitialCompanySetup(
      { id: companyId, name: companyName },
      row.setup,
      row.branches,
      row.materials,
    );
    const settings = comparisonSettings(archived, raw.bridgeFrom, row.month);
    const previous = closedMonths[monthDay(row.month, -1, 1).slice(0, 7)];
    let prior = previousSites(previous?.settings);
    if (row.month === floor && (raw.regional || raw.openingSites)) {
      // Older compact archives have eligibility only for assigned branches.
      // Reuse every known close and fall back to the oldest retained size
      // only for branches for which there was no opening metadata.
      const openingIsCleaning =
        raw.industry === cleaningIndustry && monthDay(row.month, -1, 1) >= "2027-01-01";
      const fromOpening = (branch: OpeningSite) => openingSite(branch, openingIsCleaning);
      const regional = raw.regional?.map(fromOpening) ?? [];
      const capacity = capacityBasis(raw.industry ?? "", "").key;
      const known = new Map(regional.map((site) => [site.id, site]));
      const oldest = settings.metrics.find((m) => m.id === "wasser")!.basis.key;
      const sites =
        raw.openingSites?.map(fromOpening) ??
        settings.sites.map(
          (site) =>
            known.get(site.id) ??
            (capacity === oldest
              ? site
              : { ...site, counts: { [capacity]: site.counts[oldest] ?? "" } }),
        );
      prior = { capacity, sites, regional };
    }
    bindHistory(settings, row.legacy ? undefined : prior, seeds);
    // Keep the normal rates that determined the original warnings at
    // cutover. Resolve the associated opening from its single owning month.
    if (row.initialRates) {
      const byMetric = new Map(settings.metrics.map((metric) => [metric.id, metric]));
      const last = new Map<string, SavingsReading>();
      for (const point of history) {
        const key = point.branch_id + ":" + (point.material_id ?? point.reading_type);
        const prev = last.get(key);
        if (!prev || readingMillis(point.recorded_at) > readingMillis(prev.recorded_at))
          last.set(key, point);
      }
      for (const metric of settings.metrics) metric.historySeed = { floor: row.month, series: {} };
      for (const rate of row.initialRates) {
        const id = rate.material_id ?? rate.reading_type;
        const metric = byMetric.get(id);
        if (!metric?.historySeed || !siteIds.has(rate.branch_id)) continue;
        const opening = last.get(rate.branch_id + ":" + id);
        if (rate.hasLast && !opening) throw invalid;
        metric.historySeed.series[rate.branch_id] =
          rate.hasLast && opening ? { ...rate, last: opening } : rate;
      }
    }
    // Share references only in memory. Day-one legacy copies belong to
    // that close only and must not enter the following month's series.
    closedMonths[row.month] = {
      settings,
      readings: raw.compact
        ? [...history.filter((r) => siteIds.has(r.branch_id)), ...row.readings]
        : row.readings,
    };
    if (raw.compact)
      history.push(...row.readings.filter((r) => savingsDay(new Date(r.recorded_at)) < boundary));
  }
  return { currentMonth: current, closedMonths, bridgeFrom: raw.bridgeFrom, seeds };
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
          seeds: new Map<string, NonNullable<ComparisonMetric["historySeed"]>>(),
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
  const settings = comparisonSettings(setup, history.bridgeFrom);
  const last = history.closedMonths[monthDay(current, -1, 1).slice(0, 7)];
  bindHistory(settings, previousSites(last?.settings), history.seeds);
  return { ...settings, ...history, earliest: firstMonth };
}

function comparisonSettings(setup: CompanySetupState, carryFrom: string, closedMonth?: string) {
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
  // Closings before site types were introduced retain their original comparison group.
  const cleaning =
    setup.industry === cleaningIndustry && (!closedMonth || closedMonth >= "2027-01");
  const sites = setup.branches
    .filter((site) => site.persisted)
    .flatMap<(typeof setup.branches)[number]>(({ cleaningSite: stored, ...site }) => {
      if (!cleaning) return [site];
      const usage = cleaningSite(stored);
      return usage.kind === "warehouse" ? [{ ...site, cleaningSite: usage }] : [];
    });
  return {
    ...(cleaning && { cleaning }),
    readingPlan: {
      weekday: setup.metrics?.readingWeekday ?? 1,
      strom: cleaning
        ? sites.some((site) => recordsAtSite(site, "strom"))
        : (setup.metrics?.groups.strom ?? true),
      wasser: cleaning
        ? sites.some((site) => recordsAtSite(site, "wasser"))
        : (setup.metrics?.groups.wasser ?? true),
      materials: metrics.filter((metric) => activeIds.has(metric.id)),
    },
    prices: setup.metrics?.prices,
    tariffDistricts: setup.metrics?.tariffDistricts,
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
  const through = new Date().toISOString();
  let after = "";
  for (;;) {
    let query = supabase
      .from("readings")
      .select("id,branch_id,value,unit,recorded_at,branches!inner(company_id)")
      .eq("branches.company_id", companyId)
      .eq("reading_type", isMeter ? metricId : "betriebsmittel")
      .lt("recorded_at", queryUntil)
      .lte("recorded_at", through)
      .order("id")
      .limit(500);
    // Only the oldest meter request includes earlier readings for plausibility checks.
    if (!isMeter || !includeEarlier) query = query.gte("recorded_at", queryFrom);
    if (!isMeter) query = query.eq("material_id", metricId);
    if (after) query = query.gt("id", after);
    const { data, error } = await query.abortSignal(signal);
    if (error) throw error;
    points.push(...data);
    if (data.length < 500) return points;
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
  const through = new Date().toISOString();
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
      .lte("recorded_at", through)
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
