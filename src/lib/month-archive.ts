import type { SavingsReading, Settings } from "./savings-overview";
import {
  monthDay,
  type ComparisonMetric,
  type ComparisonSite,
  type Sample,
} from "./site-comparison";
import type { ComparisonRegion } from "./regional-comparison";

export type FrozenMonth = {
  settings: Settings & {
    regions: ComparisonRegion[];
    readingPlan: {
      weekday: number;
      strom: boolean;
      wasser: boolean;
      materials: ComparisonMetric[];
    };
  };
  readings: SavingsReading[];
};

export type MonthArchive = {
  currentMonth?: string;
  closedMonths?: Record<string, FrozenMonth>;
};

// Opening cohorts use the previous month's eligibility, even if the
// industry now has a different capacity key. The current denominator
// always comes from the current sites, never from this mapped list.
export function openingSitesFor(
  metric: ComparisonMetric,
  sites: ComparisonSite[],
  priorCapacity: string,
) {
  const key = metric.basis.key;
  return key === "area" || key === priorCapacity
    ? sites
    : sites.map((site) => ({ ...site, counts: { [key]: site.counts[priorCapacity] ?? "" } }));
}

// Never blend a historic tariff or reading with data from the current configuration.
// A month preceding the first recorded observation has no reference sites.
export function settingsForMonth<T extends Settings & MonthArchive>(settings: T, month: string): T {
  const archived = settings.closedMonths?.[month];
  if (!archived && settings.currentMonth && month < settings.currentMonth) {
    return {
      ...settings,
      sites: [],
      prices: undefined,
      metrics: settings.metrics.filter((m) => m.id === "strom" || m.id === "wasser"),
      regions: [],
      readingPlan: { weekday: 1, strom: false, wasser: false, materials: [] },
    };
  }
  const period = archived
    ? { ...settings, ...archived.settings, prices: archived.settings.prices }
    : settings;
  // Also support snapshots supplied separately from the live settings.
  const prior = settings.closedMonths?.[monthDay(month, -1, 1).slice(0, 7)]?.settings;
  if (!prior?.sites || period.metrics.every((metric) => metric.openingSites)) return period;
  const capacity = prior.metrics.find((m) => m.id === "wasser")?.basis.key;
  const metrics = period.metrics.map((metric) =>
    metric.openingSites
      ? metric
      : {
          ...metric,
          openingSites: openingSitesFor(metric, prior.sites, capacity ?? metric.basis.key),
        },
  );
  return { ...period, metrics };
}

export function readingsForMonth(
  settings: MonthArchive,
  month: string,
  live: SavingsReading[],
): SavingsReading[] {
  return (
    settings.closedMonths?.[month]?.readings ??
    (settings.currentMonth && month < settings.currentMonth ? [] : live)
  );
}

export function pointsForMonth(
  settings: MonthArchive,
  month: string,
  live: Sample[],
  metricId: string,
): Sample[] {
  const archived = settings.closedMonths?.[month];
  if (!archived) return settings.currentMonth && month < settings.currentMonth ? [] : live;
  return archived.readings.filter((r) => (r.material_id ?? r.reading_type) === metricId);
}
