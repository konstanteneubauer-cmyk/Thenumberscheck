import { recordLevel, type StockLevel } from "./stock-levels";

export type StockCount = {
  site: string;
  material: string;
  name: string;
  unit: string;
  value: number;
  day: string;
  recorded_at: string;
  currentUnit: string;
};

const dayNumber = (day: string) => Date.parse(day + "T00:00:00Z") / 86_400_000;

export function stockAdvice(counts: StockCount[], today: string) {
  const groups = new Map<string, Map<string, StockLevel<StockCount>>>();
  for (const count of counts) {
    if (count.day > today) continue;
    const key = JSON.stringify([count.site, count.material]);
    const series = groups.get(key) ?? new Map<string, StockLevel<StockCount>>();
    recordLevel(series, String(Date.parse(count.recorded_at)), count);
    groups.set(key, series);
  }
  const sources: { last: StockCount; duration: number }[] = [];
  const empty: StockCount[] = [];
  for (const levels of groups.values()) {
    // A conflicting reading or a unit switch breaks the continuous stock history.
    const series: StockCount[] = [];
    for (const { reading } of [...levels.values()].sort((a, b) => a.time - b.time)) {
      if (!reading || reading.unit !== reading.currentUnit) series.length = 0;
      else series.push(reading);
    }
    const last = series.at(-1);
    if (!last || dayNumber(today) - dayNumber(last.day) > 35) continue;
    if (
      last.value === 0 &&
      series.some(
        (row) =>
          row.unit === last.unit && row.value > 0 && dayNumber(last.day) - dayNumber(row.day) <= 90,
      )
    )
      empty.push(last);
    if (last.value <= 0) continue;
    let first = last;
    const days = new Set([last.day]);
    for (let i = series.length - 2; i >= 0; i--) {
      const row = series[i];
      if (
        !row ||
        row.value !== last.value ||
        row.unit !== last.unit ||
        dayNumber(first.day) - dayNumber(row.day) > 40
      )
        break;
      days.add(row.day);
      first = row;
    }
    const duration = dayNumber(last.day) - dayNumber(first.day);
    if (duration >= 90 && days.size >= 4) sources.push({ last, duration });
  }
  return sources
    .sort((a, b) => b.duration - a.duration)
    .map((source) => ({
      ...source,
      destinations: empty
        .filter(
          (row) =>
            row.material === source.last.material &&
            row.unit === source.last.unit &&
            row.site !== source.last.site,
        )
        .map((row) => row.site),
    }));
}
