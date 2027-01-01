import { recordsAtSite } from "./cleaning-sites";
import { countedUnit, materialPriceUnit } from "./material-unit";
import { readingMillis } from "./reading-time";
import { decimalSum } from "./decimal-quantity";
import { comparableCountDays } from "./stock-advice";
import { recordLevel, type StockLevel } from "./stock-levels";
import { meterUnit, savingsDay } from "./savings";
import { toNumber } from "./setup";
import {
  compareSites,
  comparableIntervals,
  monthDay,
  type ComparisonInterval,
  type ComparisonMetric,
  type ComparisonSite,
  type Sample,
} from "./site-comparison";

export function historyMonths(last: string) {
  return [-2, -1, 0].map((offset) => monthDay(last, offset, 1).slice(0, 7));
}

type ReferenceTotals = { amount: number; size: number };

export function stockUnitForMonth(samples: Sample[], month: string, metric: ComparisonMetric) {
  if (!metric.pastPrices) return metric.unit;
  const units = new Set(
    samples
      .filter(
        (sample) =>
          Number.isFinite(readingMillis(sample.recorded_at)) &&
          savingsDay(new Date(sample.recorded_at)).startsWith(month),
      )
      .map((sample) => materialPriceUnit(metric, sample.unit)),
  );
  const [unit] = units;
  return units.size === 1 && unit && Object.hasOwn(metric.pastPrices, unit) ? unit : metric.unit;
}

export function meterMonth(
  sites: ComparisonSite[],
  samples: Sample[],
  month: string,
  metric: ComparisonMetric,
) {
  if (metric.id !== "strom" && metric.id !== "wasser") {
    const { groups } = stockComparisonGroups(sites, samples, month, metric);
    return new Map(groups.flatMap(({ usage }) => [...monthRows(usage)]));
  }
  return monthRows(compareSites(sites, samples, month, metric));
}

function monthRows(result: ReturnType<typeof compareSites>) {
  const contributors = result.peers.map((row) => ({
    id: row.site.id,
    name: row.site.name,
    size: row.size,
    amount: row.measured!.amount,
  }));
  const referenceTotals =
    result.reference === null
      ? null
      : {
          amount: decimalSum(result.peers.map((row) => row.measured!.amount)),
          size: decimalSum(result.peers.map((row) => row.size)),
          contributors,
        };
  return new Map(
    result.rows.map((row) => [
      row.site.id,
      {
        measured: row.measured,
        reason: row.reason,
        costPeers: result.leader && result.peers.includes(row) ? contributors : null,
        difference: row.difference,
        reference: row.difference !== null ? result.reference : null,
        referenceTotals: row.difference !== null ? referenceTotals : null,
        peers: result.peers.length,
        size: row.size,
      },
    ]),
  );
}

export function stockMonthLevels(samples: Sample[], month: string, unit?: string) {
  const latest = new Map<string, StockLevel<Sample>>();
  for (const sample of samples) {
    const time = readingMillis(sample.recorded_at);
    if (!Number.isFinite(time) || savingsDay(new Date(time)).slice(0, 7) !== month) continue;
    recordLevel(latest, sample.branch_id, sample);
  }
  const stocks = new Map<string, Sample>();
  const conflicts = new Set<string>();
  for (const [id, { reading }] of latest) {
    if (!reading) conflicts.add(id);
    else if (
      (unit === undefined || countedUnit(1, reading.unit) === countedUnit(1, unit)) &&
      Number.isFinite(reading.value) &&
      reading.value >= 0
    )
      stocks.set(id, reading);
  }
  return { stocks, conflicts };
}

// Each location keeps its own last counted unit. A unit change at another site
// must neither erase that balance nor introduce a different comparison unit.
export function stockComparisonGroups(
  sites: ComparisonSite[],
  samples: Sample[],
  month: string,
  metric: ComparisonMetric,
) {
  const { stocks, conflicts } = stockMonthLevels(samples, month);
  const groupSites = (members: ComparisonSite[], period: string, levels: Map<string, Sample>) => {
    const fallback = stockUnitForMonth(samples, period, metric);
    const byUnit = new Map<string, ComparisonSite[]>();
    for (const site of members) {
      const unit = materialPriceUnit(metric, levels.get(site.id)?.unit ?? fallback);
      const group = byUnit.get(unit) ?? [];
      group.push(site);
      byUnit.set(unit, group);
    }
    return byUnit;
  };
  const byUnit = groupSites(sites, month, stocks);
  // A peer changing its unit this month must not move last month's closing
  // date backwards and charge another site for the same decline twice.
  const previous = monthDay(month, -1, 1).slice(0, 7);
  const previousUnits = groupSites(
    metric.openingSites ?? sites,
    previous,
    stockMonthLevels(samples, previous).stocks,
  );
  const groups = [...byUnit].map(([unit, members]) => ({
    unit,
    members,
    // Keep all observations. Filtering out a delivery or unit change within a
    // site's own series would incorrectly treat its net decline as usage.
    usage: compareSites(
      members,
      samples,
      month,
      { ...metric, unit },
      previousUnits.get(unit) ?? [],
    ),
  }));
  return { stocks, conflicts, groups };
}

export function stockMonth(samples: Sample[], month: string, unit: string) {
  return stockMonthLevels(samples, month, unit).stocks;
}

export function observedMean(values: (number | null)[]) {
  const observed = values.filter((x): x is number => x !== null);
  return {
    value: observed.length ? observed.reduce((sum, n) => sum + n, 0) / observed.length : null,
    count: observed.length,
  };
}

export type StockWarning =
  | { kind: "conflict" }
  | { kind: "empty" }
  | { kind: "rapid-drop"; days: number; quantity: number; referenceDaily: number };

export type ReadingDetail = {
  entry: Sample;
  day: string;
  amount: number | null;
  reference: number | null;
  referenceTotals: ReferenceTotals | null;
  highUsageDays: number | null;
  highUsageDifference: number | null;
  meterWarning?: string;
  stockWarning?: StockWarning;
  stockChange?: number;
};

export function readingDetails(
  sites: ComparisonSite[],
  samples: Sample[],
  metric: ComparisonMetric,
  isStock: boolean,
) {
  sites = sites.filter((site) => recordsAtSite(site, metric.id));
  const bySite = new Map<string, Sample[]>();
  // The closing reading of one month can also appear in the next month's query.
  for (const entry of new Map(samples.map((sample) => [sample.id, sample])).values()) {
    if (!Number.isFinite(readingMillis(entry.recorded_at))) continue;
    const entries = bySite.get(entry.branch_id) ?? [];
    entries.push(entry);
    bySite.set(entry.branch_id, entries);
  }
  const comparisons: ComparisonInterval<{ row: ReadingDetail; size: number; siteId: string }>[] =
    [];
  const result = new Map<string, ReadingDetail[]>();
  const expected = isStock ? metric.unit : meterUnit[metric.id as "strom" | "wasser"];
  const valid = (sample: Sample) =>
    (isStock
      ? countedUnit(1, sample.unit) === countedUnit(1, expected) ||
        Object.hasOwn(metric.pastPrices ?? {}, materialPriceUnit(metric, sample.unit))
      : sample.unit === expected) &&
    Number.isFinite(sample.value) &&
    sample.value >= 0;
  for (const site of sites) {
    const size = toNumber(
      metric.basis.key === "area" ? site.area : (site.counts[metric.basis.key] ?? ""),
    );
    const atTime = new Map<number, Sample[]>();
    const details: ReadingDetail[] = [];
    result.set(site.id, details);
    for (const entry of bySite.get(site.id) ?? []) {
      const time = readingMillis(entry.recorded_at);
      const entries = atTime.get(time) ?? [];
      entries.push(entry);
      atTime.set(time, entries);
    }
    // Older raw readings (including sparse validation witnesses) must not
    // become ordinary consumption. Continue from the compact baseline.
    const seed = metric.historySeed?.series[site.id];
    let previous: ReadingDetail | undefined;
    if (seed?.last) {
      const entry = { ...seed.last, id: "opening:" + site.id, branch_id: site.id };
      if (valid(entry))
        previous = {
          entry,
          day: savingsDay(new Date(entry.recorded_at)),
          amount: null,
          reference: null,
          referenceTotals: null,
          highUsageDays: null,
          highUsageDifference: null,
        };
    }
    let monthBeforeDrop = seed?.monthBeforeDrop;
    const usualRates = [...(seed?.rates ?? [])];
    // Stock counts can reflect deliveries and transfers, so compare only net declines.
    let stockRates = [...(seed?.stockRates ?? [])];
    for (const time of [...atTime.keys()].sort((a, b) => a - b)) {
      const batch = atTime.get(time)!;
      const entry = batch[0]!;
      const day = savingsDay(new Date(time));
      if (metric.historySeed && day.slice(0, 7) < metric.historySeed.floor) continue;
      const identical = batch.every(
        (other) =>
          other.value === entry.value && countedUnit(1, other.unit) === countedUnit(1, entry.unit),
      );
      if (!identical) {
        for (const entry of batch)
          details.push({
            entry,
            day,
            amount: null,
            reference: null,
            referenceTotals: null,
            highUsageDays: null,
            highUsageDifference: null,
            ...(isStock
              ? { stockWarning: { kind: "conflict" as const } }
              : { meterWarning: "Widersprüchliche Zählerstände zur selben Uhrzeit" }),
          });
        previous = undefined;
        monthBeforeDrop = undefined;
        stockRates = [];
        continue;
      }
      if (
        isStock &&
        previous &&
        countedUnit(1, entry.unit) !== countedUnit(1, previous.entry.unit)
      ) {
        previous = undefined;
        stockRates = [];
      }
      const priorMeter = !isStock && valid(entry) ? previous : undefined;
      const declined = priorMeter && entry.value < priorMeter.entry.value;
      const reviewOpening = monthBeforeDrop && monthBeforeDrop !== day.slice(0, 7);
      const amount =
        priorMeter && !declined && !reviewOpening
          ? decimalSum([entry.value, -priorMeter.entry.value])
          : null;
      const row: ReadingDetail = {
        entry,
        day,
        amount,
        reference: null,
        referenceTotals: null,
        highUsageDays: null,
        highUsageDifference: null,
      };
      if (declined) {
        row.meterWarning = "Zählerstand gesunken. Eingabe oder Zählerwechsel prüfen.";
      } else if (reviewOpening) {
        row.meterWarning = "Anfangsstand nach einem Zählerrückgang prüfen.";
      }
      // A suspicious opening can manufacture a spike at the next reading.
      // Resume interval comparisons once there are two fresh readings.
      monthBeforeDrop = declined ? priorMeter.day.slice(0, 7) : undefined;
      if (amount !== null && previous && day !== previous.day) {
        const days = (Date.parse(day) - Date.parse(previous.day)) / 86_400_000;
        const elapsed = (time - readingMillis(previous.entry.recorded_at)) / 86_400_000;
        const daily = amount / elapsed;
        const upper = Math.max(0, ...usualRates);
        if (usualRates.length >= 3 && upper > 0 && daily > upper * 1.35 + 1e-10) {
          row.highUsageDays = days;
          row.highUsageDifference = daily / upper - 1;
        } else {
          // A spike must not raise the bar for the following readings.
          usualRates.push(daily);
          if (usualRates.length > 6) usualRates.shift();
        }
      }
      if (isStock && valid(entry)) {
        if (previous) row.stockChange = decimalSum([entry.value, -previous.entry.value]);
        if (entry.value === 0) {
          row.stockWarning = { kind: "empty" };
        } else if (previous && previous.entry.value > 0) {
          const calendarDays = (Date.parse(day) - Date.parse(previous.day)) / 86_400_000;
          const elapsed = (time - readingMillis(previous.entry.recorded_at)) / 86_400_000;
          const quantity = -row.stockChange!;
          // Avoid comparing same-day counts, one-off long gaps or net replenishments.
          if (comparableCountDays(calendarDays) && quantity > 0) {
            stockRates = stockRates.filter(
              ({ endDay }) => Date.parse(day) - Date.parse(endDay) <= 90 * 86_400_000,
            );
            const daily = quantity / elapsed;
            const upper = Math.max(0, ...stockRates.map((rate) => rate.daily));
            if (
              stockRates.length >= 3 &&
              upper > 0 &&
              quantity >= 2 &&
              daily > upper * 1.35 + 1e-10
            ) {
              row.stockWarning = {
                kind: "rapid-drop",
                days: elapsed,
                quantity,
                referenceDaily: upper,
              };
            } else {
              stockRates.push({ endDay: day, daily });
              if (stockRates.length > 6) stockRates.shift();
            }
          }
        }
      } else if (isStock) {
        stockRates = [];
      }
      details.push(row);
      if (
        amount !== null &&
        previous &&
        previous.day !== day &&
        Number.isFinite(size) &&
        size > 0
      ) {
        comparisons.push({
          from: previous.day,
          to: day,
          start: readingMillis(previous.entry.recorded_at),
          end: time,
          value: { row, size, siteId: site.id },
        });
      }
      previous = valid(entry) ? row : undefined;
    }
  }
  for (const group of comparableIntervals(comparisons)) {
    // Match the exact pair of local reading dates, not a calendar-month average.
    if (group.length < 3 || new Set(group.map((member) => member.siteId)).size !== group.length) {
      continue;
    }
    const referenceTotals = {
      amount: decimalSum(group.map(({ row }) => row.amount!)),
      size: decimalSum(group.map(({ size }) => size)),
    };
    for (const { row } of group) {
      row.reference = referenceTotals.amount / referenceTotals.size;
      row.referenceTotals = referenceTotals;
    }
  }
  return result;
}
