import { decimalProduct, decimalSum } from "./decimal-quantity";
import { countedUnit } from "./material-unit";
import { readingMillis } from "./reading-time";
import { savingsDay } from "./savings";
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

export function isRecentCount(day: string, today: string) {
  const age = dayNumber(today) - dayNumber(day);
  return age >= 0 && age <= 35;
}

export function comparableCountDays(days: number) {
  return days >= 4 && days <= 28;
}

type Count = {
  material_id: string | null;
  recorded_at: string;
  value: number | string;
  unit: string;
};
type StockSnapshot<T> = StockLevel<T> & { runOutAt: number | null };

// As in readingDetails, only use declines separated by 4–28 calendar days.
// Never bridge a delivery, ambiguous count or change of packaging.
function predictedRunOut(
  last: StockLevel<Count>,
  before: StockLevel<Count> | undefined,
  today: string,
) {
  if (
    !last.reading ||
    !before?.reading ||
    countedUnit(1, last.reading.unit) !== countedUnit(1, before.reading.unit)
  )
    return null;
  const day = savingsDay(new Date(last.time));
  const days = dayNumber(day) - dayNumber(savingsDay(new Date(before.time)));
  if (!isRecentCount(day, today) || !comparableCountDays(days)) return null;
  const amount = Number(last.reading.value);
  const used = decimalSum([Number(before.reading.value), -amount]);
  if (!(used > 0) || !(amount > 0)) return null;
  // Keep the inclusive seven-day boundary exact for decimal stock quantities.
  // For example, 0.6 * 7 / 0.6 would make the site a donor at 7.000000000000001 days.
  return last.time + decimalProduct(amount, last.time - before.time) / used;
}

// Cache the predicted instant, not the remaining days. Re-evaluate the same
// forecast for alerts and transfers as the clock advances without new counts.
export function coverageAt(level: StockSnapshot<unknown> | undefined, now: number) {
  return level?.runOutAt == null ? null : Math.max(0, level.runOutAt - now) / 86_400_000;
}

// Keep only the two latest distinct instants, including conflicts at either instant.
// This works for both the inventory page and paginated counts from peer sites.
export function stockSummary<T extends Count>(today: string) {
  const latest = new Map<string, StockLevel<T>>();
  const previous = new Map<string, StockLevel<T>>();
  function add(reading: T) {
    const id = reading.material_id;
    const time = readingMillis(reading.recorded_at);
    if (!id || !Number.isFinite(time)) return;
    const last = latest.get(id);
    if (last && time > last.time) previous.set(id, last);
    recordLevel(last && time < last.time ? previous : latest, id, reading);
  }
  function complete(wanted: Set<string>, boundary: number) {
    // When the page ends on a count, its conflicting twin might be on the next page.
    for (const id of wanted) {
      const last = latest.get(id);
      if (!last || last.time <= boundary) return false;
      if (!last.reading || Number(last.reading.value) === 0) continue;
      const day = savingsDay(new Date(last.time));
      if (!isRecentCount(day, today)) continue;
      if (dayNumber(day) - dayNumber(savingsDay(new Date(boundary))) > 28) continue;
      if ((previous.get(id)?.time ?? 0) <= boundary) return false;
    }
    return true;
  }
  function snapshot() {
    const result = new Map<string, StockSnapshot<T>>();
    for (const [id, last] of latest) {
      result.set(id, { ...last, runOutAt: predictedRunOut(last, previous.get(id), today) });
    }
    return result;
  }
  return { add, complete, snapshot };
}

export const reviewDays = 7;

export function coverageLabel(coverage: number) {
  if (coverage === 0) return "Rechnerisch aufgebraucht · Bestand prüfen";
  if (coverage < 1) return "Voraussichtlich weniger als ein Tag";
  const days = Math.round(coverage);
  return `Noch ca. ${days} ${days === 1 ? "Tag" : "Tage"}`;
}

export function transferOptions<S, T extends Count>(
  peers: { site: S; readings: ReadonlyMap<string, StockSnapshot<T>> | undefined }[],
  id: string,
  local: Count,
  now: number,
) {
  const today = savingsDay(new Date(now));
  const donors: { site: S; reading: T }[] = [];
  let conflict = false;
  let stale = false;
  let comparable = false;
  let scarce = false;
  const current = isRecentCount(savingsDay(new Date(local.recorded_at)), today);
  let highest = 0;
  for (const { site, readings } of peers) {
    const level = readings?.get(id);
    if (!level) continue;
    const { reading, time } = level;
    if (!reading) {
      conflict = true;
      continue;
    }
    if (countedUnit(1, reading.unit) !== countedUnit(1, local.unit)) continue;
    if (!isRecentCount(savingsDay(new Date(time)), today)) {
      stale = true;
      continue;
    }
    comparable = true;
    const amount = Number(reading.value);
    if (!current || !(amount > 0)) continue;
    const coverage = coverageAt(level, now);
    if (coverage !== null && coverage <= reviewDays) {
      scarce = true;
      continue;
    }
    if (amount > highest) {
      highest = amount;
      donors.length = 0;
    }
    if (amount === highest) donors.push({ site, reading });
  }
  let note = "Kein vergleichbarer Bestand erfasst";
  if (conflict) note = "Widersprüchliche Zählungen prüfen";
  else if (!current && (comparable || stale)) note = "Eigenen Bestand erneut zählen";
  else if (scarce) note = "Andere Standorte benötigen ihren Bestand selbst";
  else if (comparable) note = "Kein positiver Bestand gemeldet";
  else if (stale) note = "Bestand veraltet · Neu zählen";
  return { donors, note };
}

export function stockAdvice(counts: StockCount[], today: string) {
  const groups = new Map<string, Map<string, StockLevel<StockCount>>>();
  for (const count of counts) {
    if (count.day > today) continue;
    const key = JSON.stringify([count.site, count.material]);
    const series = groups.get(key) ?? new Map<string, StockLevel<StockCount>>();
    recordLevel(series, String(readingMillis(count.recorded_at)), count);
    groups.set(key, series);
  }
  const sources: { last: StockCount; duration: number }[] = [];
  const empty: StockCount[] = [];
  for (const levels of groups.values()) {
    // A conflicting reading or a unit switch breaks the continuous stock history.
    const series: StockCount[] = [];
    for (const { reading } of [...levels.values()].sort((a, b) => a.time - b.time)) {
      if (!reading || countedUnit(1, reading.unit) !== countedUnit(1, reading.currentUnit))
        series.length = 0;
      else series.push(reading);
    }
    const last = series.at(-1);
    if (!last || !isRecentCount(last.day, today)) continue;
    if (
      last.value === 0 &&
      series.some(
        (row) =>
          countedUnit(1, row.unit) === countedUnit(1, last.unit) &&
          row.value > 0 &&
          dayNumber(last.day) - dayNumber(row.day) <= 90,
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
        countedUnit(1, row.unit) !== countedUnit(1, last.unit) ||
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
            countedUnit(1, row.unit) === countedUnit(1, source.last.unit) &&
            row.site !== source.last.site,
        )
        .map((row) => row.site),
    }));
}
