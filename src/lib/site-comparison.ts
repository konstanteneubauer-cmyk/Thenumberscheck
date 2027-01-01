import { recordsAtSite } from "./cleaning-sites";
import { countedUnit } from "./material-unit";
import { readingMillis } from "./reading-time";
import { decimalProduct, decimalSum, usageGap } from "./decimal-quantity";
import type { Tariff } from "./utility-prices";
import { savingsDay, savingsMonthWindow, meterUnit } from "./savings";
import { industryCapacity, toNumber } from "./setup";
import type { CompanySetupBranch } from "./company-setup";

export type ComparisonSite = Pick<
  CompanySetupBranch,
  "id" | "name" | "area" | "counts" | "cleaningSite"
>;
export type Sample = {
  id: string;
  branch_id: string;
  recorded_at: string;
  value: number;
  unit: string;
  // A sparse rollover may have discarded the original first reading day.
  openingCandidate?: boolean;
};
export type WarningSeed = {
  rates?: number[];
  stockRates?: { endDay: string; daily: number }[];
  monthBeforeDrop?: string;
  last?: Pick<Sample, "recorded_at" | "unit" | "value">;
};
export type Basis = { key: string; label: string };
export type ComparisonMetric = {
  // The first day cannot close a month that was already sealed at midnight.
  carryFrom?: string;
  // The branches eligible at the previous close need not be eligible now.
  openingSites?: ComparisonSite[];
  regionalOpeningSites?: ComparisonSite[];
  historySeed?: { floor: string; series: Record<string, WarningSeed> };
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
  // A clipped comparison must not shorten the site's own consumption history.
  original?: Measured;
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
  const [basis] = industryCapacity(industry, custom);
  if (!basis) return { key: "area", label: "m²" };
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

type PeriodResult = { measured: Measured | null; original?: Measured; reason: string };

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
      countedUnit(1, point.sample.unit) !== countedUnit(1, unit) ||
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
  // Validate preceding checkpoints without charging the same interval twice.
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

// Find a common end-of-day checkpoint, counting each site once even
// when it sent several readings. The interval check below still enforces
// the tighter of one hour and 1% of the actual measurement duration.
function commonBalances(points: DatedSample[]) {
  const window = new Map<string, DatedSample>();
  let best = new Map<string, DatedSample>();
  let left = 0;
  points.sort(byTime);
  for (const point of points) {
    while (point.time - points[left]!.time > 3_600_000) {
      const first = points[left++]!;
      if (window.get(first.sample.branch_id) === first) window.delete(first.sample.branch_id);
    }
    window.set(point.sample.branch_id, point);
    if (window.size >= best.size) best = new Map(window);
  }
  return best;
}

// A later, isolated reading can fall on another day. Resolve both sides
// of the month boundary from the same real checkpoints, latest first.
// Never move a site away from a later shared closing or turn the month's
// first reading into its only closing just because a peer stopped reporting.
function sharedBoundary(
  groups: Map<string, DatedSample[]>,
  boundary: string,
  useLastBalance: boolean,
) {
  const priorMonth = monthDay(boundary.slice(0, 7), -1, 1);
  const balances = new Map<string, DatedSample[]>();
  const first = new Map<string, DatedSample>();
  for (const [id, points] of groups) {
    const previous = points.filter((p) => p.day >= priorMonth && p.day < boundary);
    const prior = previous.at(-1);
    if (!prior) continue;
    for (const point of previous) {
      const eligible =
        point.sample.openingCandidate ??
        (point.day === prior.day || point.day !== previous[0]!.day);
      if (!eligible) continue;
      const day = balances.get(point.day) ?? [];
      day.push(point);
      balances.set(point.day, day);
    }
    const next = points.find((p) => p.day === boundary);
    if (next) first.set(id, next);
  }
  const ends = new Map<string, DatedSample>();
  const resolved = new Set<string>();
  for (const day of [...balances.keys()].sort().reverse()) {
    const candidates = balances.get(day)!.filter((p) => !resolved.has(p.sample.branch_id));
    const prior = commonBalances(candidates);
    if (prior.size < 2) continue;
    for (const id of prior.keys()) resolved.add(id);
    // Only legacy meter periods may share a synchronized first-of-month reading.
    if (!useLastBalance) {
      const next = [...prior.keys()].flatMap((id) => first.get(id) ?? []);
      if (commonBalances(next).size === prior.size) continue;
    }
    for (const [id, point] of prior) ends.set(id, point);
  }
  return ends;
}

// Imported periods can share a day-one closing. After cutover, the prior
// month's final checkpoint always opens this month. A more distant balance
// can reveal a rollback but must never add multiple months of consumption.
// A stock count is an end balance, so the prior balance opens the next period.
function measuredPeriod(
  ordered: DatedSample[],
  metric: ComparisonMetric,
  from: string,
  to: string,
  lastDay: string,
  opening: DatedSample | undefined,
  closing: DatedSample | undefined,
): PeriodResult {
  const stock = metric.id !== "strom" && metric.id !== "wasser";
  const points = ordered.filter((p) => p.day >= from && p.day < to);
  const prior = opening ?? ordered.filter((p) => p.day < from).at(-1);
  // Keep every reading after the shared checkpoint, including ties,
  // so an intermediate drop, delivery or conflict still invalidates it.
  const priorBalances =
    prior && points.length ? ordered.filter((p) => p.time >= prior.time && p.day < from) : [];
  const carry = !!metric.carryFrom && from.slice(0, 7) >= metric.carryFrom;
  const validateOpening =
    !stock &&
    ((!opening && points[0]?.day === from && !carry) ||
      (prior && prior.day < monthDay(from.slice(0, 7), -1, 1)));
  if (
    !validateOpening &&
    (!stock || (prior && countedUnit(1, prior.sample.unit) === countedUnit(1, metric.unit)))
  ) {
    points.unshift(...priorBalances);
  }
  // With no reading on the first, the opening balance itself may have
  // dropped at the end of the previous month. Validate that boundary too.
  const beforeOpening =
    !stock && points.length ? ordered.filter((p) => p.time < points[0]!.time).at(-1) : undefined;
  const checks = beforeOpening ? ordered.filter((p) => p.time === beforeOpening.time) : [];
  if (!stock && points.length && (!metric.carryFrom || to.slice(0, 7) < metric.carryFrom))
    points.push(...ordered.filter((p) => p.day === to));
  function measure(window: DatedSample[]) {
    const whole =
      (window[0]?.day === from ||
        ((stock || carry) && window[0]?.day === monthDay(from.slice(0, 7), 0, 0))) &&
      (window.at(-1)?.day === to || window.at(-1)?.day === lastDay);
    return stock
      ? stockPeriod(window, metric.unit, whole)
      : meterPeriod(window, metric, whole, to, checks);
  }
  const full = measure(points);
  if (!closing || !full.measured || closing.time >= readingMillis(full.measured.last.recorded_at))
    return full;
  // Validate the full sequence first. Otherwise choosing the shared morning
  // count could hide an evening restock or a rollback on the following first.
  const clipped = measure(points.filter((p) => p.time <= closing.time));
  if (clipped.measured && full.measured.to < to) clipped.measured.newerThrough = full.measured.to;
  return { ...clipped, original: full.measured };
}

export const materialDifference = 0.15;
export function isAboveCompanyReference(row: SiteResult) {
  return row.difference !== null && row.difference >= materialDifference - 1e-12;
}

// A short partial submission must not displace a much longer measurement
// even when several locations have started reporting in the same week.
// Ignore singletons: their duration cannot support a comparison.
function comparisonDays(group: SiteResult[]) {
  if (group.length < 2) return 0;
  const { from, to } = group[0]!.measured!;
  return Math.max(1, (Date.parse(to) - Date.parse(from)) / 86_400_000);
}

export function compareSites(
  sites: ComparisonSite[],
  samples: Sample[],
  month: string,
  metric: ComparisonMetric,
  openingSites: ComparisonSite[] = metric.openingSites ?? sites,
) {
  const sameOpening = sites === openingSites;
  sites = sites.filter((site) => recordsAtSite(site, metric.id));
  openingSites = sameOpening
    ? sites
    : openingSites.filter((site) => recordsAtSite(site, metric.id));
  const groups = new Map<string, DatedSample[]>(sites.map((site) => [site.id, []]));
  if (openingSites !== sites) {
    for (const site of openingSites) groups.set(site.id, []);
  }
  const { from, to } = savingsMonthWindow(month);
  const stock = metric.id !== "strom" && metric.id !== "wasser";
  const previousMonth = monthDay(month, -1, 1);
  const lastDay = monthDay(month, 1, 0);
  for (const sample of samples) {
    const list = groups.get(sample.branch_id);
    if (!list) continue;
    const time = readingMillis(sample.recorded_at);
    if (!Number.isFinite(time)) continue;
    const day = savingsDay(new Date(time));
    if ((stock && day < previousMonth) || day > to) continue;
    list.push({ sample, time, day });
  }
  const sizeOf = (site: ComparisonSite) =>
    toNumber(metric.basis.key === "area" ? site.area : (site.counts[metric.basis.key] ?? ""));
  const eligible = new Map<string, DatedSample[]>();
  const series = sites.map((site) => {
    const size = sizeOf(site);
    const points = groups.get(site.id)!.sort(byTime);
    const validSize = Number.isFinite(size) && size > 0;
    if (validSize) eligible.set(site.id, points);
    return { site, size, validSize, points };
  });
  const openingPeers = openingSites === sites ? eligible : new Map<string, DatedSample[]>();
  if (openingSites !== sites) {
    for (const site of openingSites) {
      const size = sizeOf(site);
      if (Number.isFinite(size) && size > 0)
        openingPeers.set(site.id, eligible.get(site.id) ?? groups.get(site.id)!.sort(byTime));
    }
  }
  const carry = !!metric.carryFrom && month >= metric.carryFrom;
  const opening = sharedBoundary(openingPeers, from, stock || carry);
  const closing = sharedBoundary(
    eligible,
    to,
    stock || (!!metric.carryFrom && to.slice(0, 7) >= metric.carryFrom),
  );
  const rows: SiteResult[] = series.map(({ site, size, validSize, points }) => {
    const { measured, original, reason } = measuredPeriod(
      points,
      metric,
      from,
      to,
      lastDay,
      opening.get(site.id),
      closing.get(site.id),
    );
    return {
      site,
      measured,
      ...(original && { original }),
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
    const start = readingMillis(first.recorded_at);
    const end = readingMillis(last.recorded_at);
    intervals.push({ from: row.measured.from, to: row.measured.to, start, end, value: row });
  }
  const cohorts = comparableIntervals(intervals, (row) => row.site.id);
  let longest = Math.max(0, ...cohorts.map(comparisonDays));
  if (intervals.length > 1 && !cohorts.some((group) => group.length === intervals.length)) {
    // A site may have started early or read again after its peers. Search
    // real, validated checkpoints by opening date so a single extra reading
    // at either end cannot disqualify an otherwise comparable site.
    const starts = new Map<string, Map<SiteResult, DatedSample[]>>();
    for (const { start, end, value: row } of intervals) {
      for (const point of groups.get(row.site.id)!) {
        // Preserve the opening inventory. Only the end of a stock count
        // series can be clipped to the most recent shared count.
        if (
          point.time < start ||
          point.time >= end ||
          ((stock || point.day < from) && point.time !== start)
        )
          continue;
        const bySite = starts.get(point.day) ?? new Map<SiteResult, DatedSample[]>();
        const readings = bySite.get(row) ?? [];
        readings.push(point);
        bySite.set(row, readings);
        starts.set(point.day, bySite);
      }
    }
    // A longer comparison of fewer sites can beat a short comparison of
    // more sites. Never prune an interval just because it has fewer members.
    const previousLast = monthDay(month, 0, 0);
    const latestEnd = intervals
      .map((i) => i.to)
      .sort()
      .at(-1)!;
    for (const day of [...starts.keys()].sort()) {
      const bySite = starts.get(day)!;
      if (bySite.size < 2) continue;
      const maxDays = Math.max(1, (Date.parse(latestEnd) - Date.parse(day)) / 86_400_000);
      if (maxDays < longest / 2) break;
      const candidates: ComparisonInterval<SiteResult>[] = [];
      for (const [row, openings] of bySite) {
        const original = row.measured!;
        const start = readingMillis(original.first.recorded_at);
        const end = readingMillis(original.last.recorded_at);
        const endings = groups
          .get(row.site.id)!
          .filter(
            (point) => point.day >= from && point.time > openings[0]!.time && point.time <= end,
          );
        for (const opening of openings) {
          for (const point of endings) {
            if (point.time <= opening.time) continue;
            // Only already validated series reach here. A flat sub-period
            // of a declining stock series is not a zero-consumption target.
            if (stock && (opening.day === point.day || opening.sample.value <= point.sample.value))
              continue;
            const measured: Measured = {
              first: opening.sample,
              last: point.sample,
              from: opening.day,
              to: point.day,
              whole:
                (opening.day === from || ((stock || carry) && opening.day === previousLast)) &&
                (point.day === lastDay || point.day === to),
              amount: stock
                ? decimalSum([opening.sample.value, -point.sample.value])
                : meterAmount(opening.sample, point.sample, metric),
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
        if (group.length < 2) continue;
        const days = comparisonDays(group);
        if (days < longest / 2) continue;
        longest = Math.max(longest, days);
        cohorts.push(group);
      }
    }
  }
  // Require at least half the longest real comparison, then maximize
  // the number of comparable sites. Never sum overlapping intervals.
  const ordered = cohorts
    .filter((group) => comparisonDays(group) >= longest / 2)
    .sort(
      (a, b) =>
        Number(stock && b[0]!.measured!.whole && b.length >= 2) -
          Number(stock && a[0]!.measured!.whole && a.length >= 2) ||
        b.length - a.length ||
        comparisonDays(b) - comparisonDays(a) ||
        Number(b[0]!.measured!.whole) - Number(a[0]!.measured!.whole) ||
        b[0]!.measured!.to.localeCompare(a[0]!.measured!.to) ||
        a[0]!.measured!.from.localeCompare(b[0]!.measured!.from) ||
        readingMillis(b[0]!.measured!.last.recorded_at) -
          readingMillis(a[0]!.measured!.last.recorded_at),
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
      if (row.measured && (peer.measured.newerThrough || peer.measured.earlierFrom)) {
        row.original ??= row.measured;
      }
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
