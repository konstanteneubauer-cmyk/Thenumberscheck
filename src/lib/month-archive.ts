import type { SavingsReading, Settings } from "./savings-overview";
import type { ComparisonMetric, Sample } from "./site-comparison";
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

// Never blend a historic tariff or reading with data from the current configuration.
// A month preceding the first recorded observation has no reference sites.
export function settingsForMonth<T extends Settings & MonthArchive>(settings: T, month: string): T {
  const archived = settings.closedMonths?.[month];
  if (archived) return { ...settings, ...archived.settings, prices: archived.settings.prices };
  if (settings.currentMonth && month < settings.currentMonth) {
    return {
      ...settings,
      sites: [],
      prices: undefined,
      metrics: settings.metrics.filter((m) => m.id === "strom" || m.id === "wasser"),
      regions: [],
      readingPlan: { weekday: 1, strom: false, wasser: false, materials: [] },
    };
  }
  return settings;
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
