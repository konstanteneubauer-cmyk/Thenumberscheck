import { decimalProduct, decimalSum, usageGap } from "./decimal-quantity";
import type { Tariff } from "./utility-prices";
import { savingsDay, savingsMonthWindow, meterUnit } from "./savings";
import { denominatorsFor, toNumber } from "./setup";
import type { CompanySetupBranch } from "./company-setup";

export type ComparisonSite = Pick<CompanySetupBranch, "id" | "name" | "area" | "counts">;
export type Sample = {
  id: string;
  branch_id: string;
  recorded_at: string;
  value: number;
  unit: string;
};
export type Basis = { key: string; label: string };
export type ComparisonMetric = {
  pastPrices?: Record<string, Tariff>;
  tariff?: Tariff;
  id: string;
  label: string;
  unit: string;
  basis: Basis;
};
export type Measured = {
  first: Sample;
  last: Sample;
  amount: number;
  from: string;
  to: string;
  whole: boolean;
  newerThrough?: string;
  earlierFrom?: string;
};
export type SiteResult = {
  site: ComparisonSite;
  size: number;
  measured: Measured | null;
  intensity: number | null;
  difference: number | null;
  excess: number | null;
  reason: string;
};

const singular: Record<string, string> = {
  seats: "Sitzplatz",
  members: "Mitglied",
  children: "Kind",
  residents: "Bewohner",
  rooms: "Zimmer",
  places: "Behandlungsplatz",
};

const plurals = new Map([
  ["Sitzplatz", "Sitzplätze"],
  ["Mitglied", "Mitglieder"],
  ["Kind", "Kinder"],
  ["Behandlungsplatz", "Behandlungsplätze"],
  ["Kindergartenplatz", "Kindergartenplätze"],
  ["Vergleichsgröße", "Vergleichsgrößen"],
]);

export function countedBasis(label: string, count: number) {
  return count === 1 ? label : (plurals.get(label) ?? label);
}

export function capacityBasis(industry: string, custom: string): Basis {
  const basis = denominatorsFor(industry, custom)[0]!;
  return { key: basis.key, label: singular[basis.key] ?? basis.label };
}

export function materialBasis(name: string, capacity: Basis): Basis {
  const product = name.toLocaleLowerCase("de-DE").replace(/[\s-]+/g, "");
  return /bodenreiniger|bodenreinigungsmittel/.test(product)
    ? { key: "area", label: "m²" }
    : capacity;
}

export function monthDay(month: string, monthOffset: number, day: number) {
  const date = new Date(month + "-01T12:00:00Z");
  date.setUTCMonth(date.getUTCMonth() + monthOffset, day);
  return date.toISOString().slice(0, 10);
}

const monthFormat = new Intl.DateTimeFormat("de-DE", {
  month: "long",
  year: "numeric",
  timeZone: "UTC",
});
export function monthName(month: string) {
  return monthFormat.format(new Date(month + "-15T12:00:00Z"));
}
export function monthOptions(current: string, earliest: string) {
  const options = [];
  for (let month = current; month >= earliest; month = monthDay(month, -1, 1).slice(0, 7)) {
    options.push({ id: month, label: monthName(month) });
  }
  return options;
}

type DatedSample = { sample: Sample; time: number; day: string };
const byTime = (a: DatedSample, b: DatedSample) =>
  a.time - b.time || a.sample.id.localeCompare(b.sample.id);

export type ComparisonInterval<T> = {
  from: string;
  to: string;
  start: number;
  end: number;
  value: T;
};

// Keep measured quantities intact. On the same pair of Berlin dates allow
// small timing differences (1% of the shorter duration, at most one hour).
// Within a single day the actual time of day still identifies the interval.
export function comparableIntervals<T>(
  intervals: ComparisonInterval<T>[],
  siteId?: (value: T) => string,
) {
  type Entry = { start: number; end: number; minutes: number; value: T };
  const dates = new Map<string, Entry[]>();
  for (const { from, to, start, end, value } of intervals) {
    const first = Math.floor(start / 60000);
    const last = Math.floor(end / 60000);
    const key = from === to ? [from, first, last].join("/") : [from, to].join("/");
    const group = dates.get(key) ?? [];
    group.push({ start: first, end: last, minutes: last - first, value });
    dates.set(key, group);
  }
  return [...dates.values()].map((group) => {
    // Equal durations alone can describe almost disjoint shifts. Limit the
    // spread of both endpoints as well as the duration across the entire
    // cohort, without letting a chain of near matches expand the tolerance.
    group.sort((a, b) => a.end - b.end || a.start - b.start);
    let best: Entry[] = [];
    let latestEnd = -Infinity;
    for (const min of new Set(group.map((entry) => entry.minutes))) {
      const tolerance = Math.min(60, min / 100);
      const candidates = group.filter((e) => e.minutes >= min && e.minutes <= min + tolerance);
      if (candidates.length < best.length) continue;
      for (const start of new Set(candidates.map((entry) => entry.start))) {
        const window = candidates.filter((e) => e.start >= start && e.start <= start + tolerance);
        // A site may have several readings on one date. Use only its latest
        // compatible reading, so the site never contributes multiple times.
        const bySite = new Map<string | Entry, Entry>();
        let left = 0;
        for (const entry of window) {
          while (entry.end - window[left]!.end > tolerance) {
            const expired = window[left++]!;
            const key = siteId?.(expired.value) ?? expired;
            if (bySite.get(key) === expired) bySite.delete(key);
          }
          bySite.set(siteId?.(entry.value) ?? entry, entry);
          if (bySite.size > best.length || (bySite.size === best.length && entry.end > latestEnd)) {
            best = [...bySite.values()];
            latestEnd = entry.end;
          }
        }
        if (best.length === candidates.length) break;
      }
      if (best.length === group.length) break;
    }
    return best.map((entry) => entry.value);
  });
}

function meterAmount(first: Sample, last: Sample, metric: ComparisonMetric) {
  return decimalProduct(decimalSum([last.value, -first.value]), metric.id === "wasser" ? 1000 : 1);
}

type PeriodResult = { measured: Measured | null; reason: string };

function stockPeriod(points: DatedSample[], unit: string, whole: boolean): PeriodResult {
  const first = points[0];
  const last = points.at(-1);
  if (!first || !last || points.length < 2) {
    return { measured: null, reason: "Mindestens zwei Zählungen erforderlich" };
  }
  let previous = first;
  let replenished = false;
  for (const point of points) {
    const { value } = point.sample;
    if (
      point.sample.unit !== unit ||
      !Number.isFinite(value) ||
      value < 0 ||
      (point.time === previous.time && previous.sample.value !== value)
    ) {
      return { measured: null, reason: "Bestand oder Einheit prüfen" };
    }
    if (value > previous.sample.value) replenished = true;
    previous = point;
  }
  // With stock snapshots alone a delivery can hide consumption. Never use
  // a net increase, a mixed series or a flat stock as a zero-usage target.
  const amount = decimalSum([first.sample.value, -last.sample.value]);
  if (replenished) {
    return {
      measured: null,
      reason: "Bestand gestiegen. Verbrauch ohne Zugangsmenge nicht bestimmbar.",
    };
  }
  if (first.day === last.day) {
    return { measured: null, reason: "Zählungen an zwei verschiedenen Tagen erforderlich" };
  }
  if (amount <= 0) {
    return { measured: null, reason: "Verbrauch aus Beständen nicht bestimmbar" };
  }
  return {
    measured: {
      first: first.sample,
      last: last.sample,
      amount,
      from: first.day,
      to: last.day,
      whole,
    },
    reason: "",
  };
}

function meterPeriod(
  points: DatedSample[],
  metric: ComparisonMetric,
  whole: boolean,
  closingDay: string,
  previousBalances: DatedSample[],
): PeriodResult {
  const first = points[0];
  // Only the first balance closes this month. Validate the rest of that
  // day too: a lower or conflicting reading casts doubt on that balance.
  const last = points.find((p) => p.day === closingDay) ?? points.at(-1);
  if (!first || !last) return { measured: null, reason: "Ablesungen fehlen" };
  // A reading on day one opens the month but must still be plausible relative
  // to the preceding meter balance. Never include that extra interval in usage.
  let previous: DatedSample | undefined;
  for (const p of [...previousBalances, ...points]) {
    if (
      p.sample.unit !== meterUnit[metric.id as "strom" | "wasser"] ||
      !Number.isFinite(p.sample.value) ||
      p.sample.value < 0
    ) {
      return { measured: null, reason: "Wert oder Einheit prüfen" };
    }
    if (previous && p.time === previous.time && p.sample.value !== previous.sample.value) {
      return { measured: null, reason: "Widersprüchliche Zählerstände" };
    }
    if (previous && p.sample.value < previous.sample.value)
      return { measured: null, reason: "Zählerwechsel oder Rückgang prüfen" };
    previous = p;
  }
  if (first.time === last.time) {
    return { measured: null, reason: "Zweiter Zählerstand fehlt" };
  }
  return {
    measured: {
      first: first.sample,
      last: last.sample,
      from: first.day,
      to: last.day,
      whole,
      amount: meterAmount(first.sample, last.sample, metric),
    },
    reason: "",
  };
}

// A meter reading on the first closes the preceding month. Without that
// reading, bridge to the previous month only. A more distant balance
// can reveal a rollback but must never add multiple months of consumption.
// A stock count is an end balance, so the prior balance opens the next period.
function measuredPeriod(
  ordered: DatedSample[],
  metric: ComparisonMetric,
  from: string,
  to: string,
  lastDay: string,
): PeriodResult {
  const stock = metric.id !== "strom" && metric.id !== "wasser";
  const points = ordered.filter((p) => p.day >= from && p.day < to);
  const prior = ordered.filter((p) => p.day < from).at(-1);
  // Keep ties so contradictory readings are rejected by the normal checks.
  const priorBalances = prior && points.length ? ordered.filter((p) => p.time === prior.time) : [];
  const validateOpening =
    !stock && (points[0]?.day === from || (prior && prior.day < monthDay(from.slice(0, 7), -1, 1)));
  if (!validateOpening && (!stock || prior?.sample.unit === metric.unit)) {
    points.unshift(...priorBalances);
  }
  // With no reading on the first, the opening balance itself may have
  // dropped at the end of the previous month. Validate that boundary too.
  const beforeOpening =
    !stock && points.length ? ordered.filter((p) => p.time < points[0]!.time).at(-1) : undefined;
  const checks = beforeOpening ? ordered.filter((p) => p.time === beforeOpening.time) : [];
  if (!stock && points.length) {
    points.push(...ordered.filter((p) => p.day === to));
  }
  const whole =
    (points[0]?.day === from || (stock && points[0]?.day === monthDay(from.slice(0, 7), 0, 0))) &&
    (points.at(-1)?.day === to || points.at(-1)?.day === lastDay);
  return stock
    ? stockPeriod(points, metric.unit, whole)
    : meterPeriod(points, metric, whole, to, checks);
}

export const materialDifference = 0.15;
export function isAboveCompanyReference(row: SiteResult) {
  return row.difference !== null && row.difference >= materialDifference - 1e-12;
}

export function compareSites(
  sites: ComparisonSite[],
  samples: Sample[],
  month: string,
  metric: ComparisonMetric,
) {
  const groups = new Map<string, DatedSample[]>();
  const { from, to } = savingsMonthWindow(month);
  const stock = metric.id !== "strom" && metric.id !== "wasser";
  const previousMonth = monthDay(month, -1, 1);
  const lastDay = monthDay(month, 1, 0);
  for (const sample of samples) {
    const time = Date.parse(sample.recorded_at);
    if (!Number.isFinite(time)) continue;
    const day = savingsDay(new Date(time));
    if ((stock && day < previousMonth) || day > to) continue;
    const list = groups.get(sample.branch_id) ?? [];
    list.push({ sample, time, day });
    groups.set(sample.branch_id, list);
  }
  const rows: SiteResult[] = sites.map((site) => {
    const size = toNumber(
      metric.basis.key === "area" ? site.area : (site.counts[metric.basis.key] ?? ""),
    );
    const points = (groups.get(site.id) ?? []).sort(byTime);
    const { measured, reason } = measuredPeriod(points, metric, from, to, lastDay);
    const validSize = Number.isFinite(size) && size > 0;
    return {
      site,
      measured,
      size,
      intensity: measured && validSize ? measured.amount / size : null,
      reason:
        reason ||
        (validSize ? "" : metric.basis.key === "area" ? "Fläche fehlt" : "Kapazität fehlt"),
      difference: null,
      excess: null,
    };
  });

  const intervals: ComparisonInterval<SiteResult>[] = [];
  for (const row of rows) {
    if (!row.measured || row.intensity === null) continue;
    const { first, last } = row.measured;
    const start = Date.parse(first.recorded_at);
    const end = Date.parse(last.recorded_at);
    intervals.push({ from: row.measured.from, to: row.measured.to, start, end, value: row });
  }
  let cohorts = comparableIntervals(intervals, (row) => row.site.id);
  if (
    !stock &&
    intervals.length > 1 &&
    !cohorts.some((group) => group.length === intervals.length)
  ) {
    // A site may have started early or read again after its peers. Search
    // real, validated checkpoints by opening date so a single extra reading
    // at either end cannot disqualify an otherwise comparable site.
    const starts = new Map<string, Map<SiteResult, DatedSample[]>>();
    for (const { start, end, value: row } of intervals) {
      for (const point of groups.get(row.site.id)!) {
        if (point.time < start || point.time >= end || (point.day < from && point.time !== start))
          continue;
        const bySite = starts.get(point.day) ?? new Map<SiteResult, DatedSample[]>();
        const readings = bySite.get(row) ?? [];
        readings.push(point);
        bySite.set(row, readings);
        starts.set(point.day, bySite);
      }
    }
    // Only expand one day at a time. Dates with too few participating
    // sites cannot improve the current result. The earliest start wins ties.
    let bestSize = Math.max(2, ...cohorts.map((group) => group.length));
    for (const day of [...starts.keys()].sort()) {
      const bySite = starts.get(day)!;
      if (bySite.size < bestSize) continue;
      const candidates: ComparisonInterval<SiteResult>[] = [];
      for (const [row, openings] of bySite) {
        const original = row.measured!;
        const start = Date.parse(original.first.recorded_at);
        const end = Date.parse(original.last.recorded_at);
        const endings = groups
          .get(row.site.id)!
          .filter(
            (point) => point.day >= from && point.time > openings[0]!.time && point.time <= end,
          );
        for (const opening of openings) {
          for (const point of endings) {
            if (point.time <= opening.time) continue;
            const measured: Measured = {
              first: opening.sample,
              last: point.sample,
              from: opening.day,
              to: point.day,
              whole: opening.day === from && (point.day === lastDay || point.day === to),
              amount: meterAmount(opening.sample, point.sample, metric),
            };
            if (point.time < end) measured.newerThrough = original.to;
            if (opening.time > start) measured.earlierFrom = original.from;
            candidates.push({
              from: measured.from,
              to: measured.to,
              start: opening.time,
              end: point.time,
              value: { ...row, measured, intensity: measured.amount / row.size },
            });
          }
        }
      }
      for (const group of comparableIntervals(candidates, (row) => row.site.id)) {
        if (group.length < bestSize) continue;
        if (group.length > bestSize) cohorts = [];
        bestSize = group.length;
        cohorts.push(group);
      }
      if (bestSize === intervals.length && cohorts.some((group) => group.length === bestSize))
        break;
    }
  }
  const ordered = cohorts.sort(
    (a, b) =>
      Number(stock && b[0]!.measured!.whole && b.length >= 2) -
        Number(stock && a[0]!.measured!.whole && a.length >= 2) ||
      b.length - a.length ||
      Number(b[0]!.measured!.whole) - Number(a[0]!.measured!.whole) ||
      b[0]!.measured!.to.localeCompare(a[0]!.measured!.to) ||
      a[0]!.measured!.from.localeCompare(b[0]!.measured!.from) ||
      Date.parse(b[0]!.measured!.last.recorded_at) - Date.parse(a[0]!.measured!.last.recorded_at),
  );
  const peers = ordered[0] ?? [];
  const newerThrough = peers
    .map((r) => r.measured?.newerThrough ?? "")
    .sort()
    .at(-1);
  const earlierFrom = peers.flatMap((r) => r.measured?.earlierFrom ?? []).sort()[0];
  if (newerThrough || earlierFrom) {
    // Every participating site must use the same end date in the benchmark,
    // detail panel, regional rollup and savings calculation.
    const chosen = new Map(peers.map((peer) => [peer.site.id, peer]));
    for (const row of rows) {
      const peer = chosen.get(row.site.id);
      if (!peer?.measured) continue;
      row.measured = peer.measured;
      if (newerThrough) row.measured.newerThrough = newerThrough;
      if (earlierFrom) row.measured.earlierFrom = earlierFrom;
      row.intensity = peer.intensity;
    }
  }
  const period = peers[0]?.measured ?? null;
  const totalSize = decimalSum(peers.map((row) => row.size));
  const totalUsage = decimalSum(peers.map((row) => row.measured!.amount));
  const reference = peers.length >= 3 ? totalUsage / totalSize : null;
  const ids = new Set(peers.map((row) => row.site.id));
  for (const row of rows) {
    if (row.intensity === null) continue;
    if (!ids.has(row.site.id)) {
      row.reason = "Anderer Ablesezeitraum";
      continue;
    }
    if (reference !== null && reference > 0) {
      row.excess = usageGap(row.measured!.amount, row.size, totalUsage, totalSize);
      row.difference = row.excess / (reference * row.size);
    }
  }
  rows.sort(
    (a, b) =>
      Number(!!a.reason) - Number(!!b.reason) ||
      (b.intensity ?? -1) - (a.intensity ?? -1) ||
      a.site.name.localeCompare(b.site.name, "de"),
  );
  const priority =
    rows.filter(isAboveCompanyReference).sort((a, b) => b.excess! - a.excess!)[0] ?? null;
  const comparable = rows.filter((row) => ids.has(row.site.id));
  // A stationary meter is a reading, but cannot justify a 100% savings target.
  const leader =
    comparable.length >= 2 && comparable.every((row) => row.intensity! > 0)
      ? comparable.reduce((best, row) => (row.intensity! < best.intensity! ? row : best))
      : null;
  return { rows, peers: comparable, period, reference, priority, leader };
}
