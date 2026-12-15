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
export type ComparisonMetric = { pastPrices?: Record<string, Tariff>; tariff?: Tariff; id: string; label: string; unit: string; basis: Basis };
export type Measured = {
  first: Sample;
  last: Sample;
  amount: number;
  from: string;
  to: string;
  whole: boolean;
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
  return /bodenreiniger|bodenreinigungsmittel/.test(product) ? { key: "area", label: "m²" } : capacity;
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
export function comparableIntervals<T>(intervals: ComparisonInterval<T>[]) {
  const dates = new Map<string, { minutes: number; value: T }[]>();
  for (const { from, to, start, end, value } of intervals) {
    const first = Math.floor(start / 60000);
    const last = Math.floor(end / 60000);
    const key = from === to ? [from, first, last].join("/") : [from, to].join("/");
    const group = dates.get(key) ?? [];
    group.push({ minutes: last - first, value });
    dates.set(key, group);
  }
  return [...dates.values()].map((group) => {
    // Find the largest window whose extremes still match. This avoids
    // rounding boundaries and chains of individually similar intervals.
    group.sort((a, b) => a.minutes - b.minutes);
    let left = 0;
    let bestStart = 0;
    let length = 0;
    for (const [right, entry] of group.entries()) {
      while (entry.minutes - group[left]!.minutes > Math.min(60, group[left]!.minutes / 100)) {
        left++;
      }
      if (right - left + 1 > length) {
        bestStart = left;
        length = right - left + 1;
      }
    }
    return group.slice(bestStart, bestStart + length).map(({ value }) => value);
  });
}

type PeriodResult = { measured: Measured | null; reason: string };

function stockPeriod(points: DatedSample[], unit: string, whole: boolean): PeriodResult {
  const first = points[0];
  const last = points.at(-1);
  if (!first || !last || first.day === last.day) {
    return { measured: null, reason: "Mindestens zwei Zählungen erforderlich" };
  }
  let previous = first;
  let replenished = false;
  for (const point of points) {
    const { value } = point.sample;
    if (point.sample.unit !== unit || !Number.isFinite(value) || value < 0 ||
        (point.time === previous.time && previous.sample.value !== value)) {
      return { measured: null, reason: "Bestand oder Einheit prüfen" };
    }
    if (value > previous.sample.value) replenished = true;
    previous = point;
  }
  // With stock snapshots alone a delivery can hide consumption. Never use
  // a net increase, a mixed series or a flat stock as a zero-usage target.
  const amount = first.sample.value - last.sample.value;
  if (replenished || amount <= 0) {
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
      amount: (last.sample.value - first.sample.value) * (metric.id === "wasser" ? 1000 : 1),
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
    const { from, to, first, last } = row.measured;
    intervals.push({
      from,
      to,
      start: Date.parse(first.recorded_at),
      end: Date.parse(last.recorded_at),
      value: row,
    });
  }
  const ordered = comparableIntervals(intervals).sort(
    (a, b) =>
      Number(b[0]!.measured!.whole && b.length >= 2) -
        Number(a[0]!.measured!.whole && a.length >= 2) ||
      b.length - a.length ||
      Number(b[0]!.measured!.whole) - Number(a[0]!.measured!.whole) ||
      b[0]!.measured!.to.localeCompare(a[0]!.measured!.to) ||
      a[0]!.measured!.from.localeCompare(b[0]!.measured!.from),
  );
  const peers = ordered[0] ?? [];
  const period = peers[0]?.measured ?? null;
  const totalSize = peers.reduce((sum, row) => sum + row.size, 0);
  const reference =
    peers.length >= 3
      ? peers.reduce((sum, row) => sum + row.measured!.amount, 0) / totalSize
      : null;
  const ids = new Set(peers.map((row) => row.site.id));
  for (const row of rows) {
    if (row.intensity === null) continue;
    if (!ids.has(row.site.id)) {
      row.reason = "Anderer Ablesezeitraum";
      continue;
    }
    if (reference !== null && reference > 0) {
      row.difference = row.intensity / reference - 1;
      row.excess = row.measured!.amount - reference * row.size;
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
