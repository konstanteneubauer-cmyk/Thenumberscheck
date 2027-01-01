import { recordsAtSite } from "./cleaning-sites";
import { readingMillis } from "./reading-time";
import { readingsForMonth, settingsForMonth, type MonthArchive } from "./month-archive";
import {
  compareSites,
  isAboveCompanyReference,
  monthDay,
  type ComparisonMetric,
  type ComparisonSite,
  type Sample,
} from "./site-comparison";
import { stockComparisonGroups } from "./site-history";
import { decimalProduct, decimalSum, usageGap } from "./decimal-quantity";
import { priorMeterReadings } from "./meter-baseline";
import { savingsDay } from "./savings";
import { branchPrice, priceNumber, sitePrice, type UtilityPrices } from "./utility-prices";
import { isMeterMetric } from "./meter-savings";

export type SavingsReading = Sample & { reading_type: string; material_id: string | null };
export type Settings = MonthArchive & {
  sites: ComparisonSite[];
  metrics: ComparisonMetric[];
  prices?: UtilityPrices | undefined;
};
export function money(value: number) {
  // Remove binary multiplication noise at half cents (e.g. 3 × 0.075).
  const cents = Number((Math.abs(value) * 100).toPrecision(15));
  return (Math.sign(value) * Math.round(cents)) / 100;
}
export function sumKnown(values: (number | null)[]) {
  const known = values.filter((v) => v !== null);
  return known.length ? money(known.reduce((a, b) => a + b, 0)) : null;
}
// Subtract tariffs at their entered decimal scale. For example, a difference
// of 9.99 and 9.98 must remain 0.01 even when multiplied by many units.
function tariffDifference(rate: number, best: number) {
  const decimals = (n: number) => {
    const [digits, exponent] = n.toString().split("e");
    return (digits!.split(".")[1]?.length ?? 0) - Number(exponent ?? 0);
  };
  const precision = Math.max(0, decimals(rate), decimals(best));
  return precision > 100 ? rate - best : Number((rate - best).toFixed(precision));
}
export function pricedSites(sites: ComparisonSite[], price: (id: string) => string) {
  const rates = sites.map((site) => ({ site, rate: priceNumber(price(site.id)) }));
  const ranked = rates
    .flatMap(({ site, rate }) => (rate === null ? [] : [{ site, rate }]))
    .sort((a, b) => a.rate - b.rate);
  const best = ranked.length > 1 ? ranked[0] : undefined;
  return rates.map(({ site, rate }) => ({
    site,
    rate,
    best,
    delta: rate !== null && best ? tariffDifference(rate, best.rate) : null,
  }));
}
function meterReport(
  settings: Settings,
  metric: ComparisonMetric,
  points: Sample[],
  month: string,
  closed: boolean,
) {
  const scale = metric.id === "wasser" ? 1000 : 1;
  const { prices } = settings;
  const sites = settings.sites.filter((site) => recordsAtSite(site, metric.id));
  const result = compareSites(sites, points, month, metric);
  const { leader } = result;
  const reference = leader ? leader.intensity! / scale : null;
  const rows = pricedSites(sites, (id) => sitePrice(prices, metric.id, id)).map((price) => {
    const row = result.rows.find((r) => r.site.id === price.site.id)!;
    const amount = row.measured ? decimalProduct(row.measured.amount, 1 / scale) : null;
    const comparable = result.peers.includes(row) && reference !== null;
    const excess =
      comparable && amount !== null && leader?.measured
        ? Math.max(
            0,
            usageGap(
              amount,
              row.size,
              decimalProduct(leader.measured.amount, 1 / scale),
              leader.size,
            ),
          )
        : null;
    const expected = comparable ? (excess === 0 ? amount : reference! * row.size) : null;
    const saving =
      excess === null || (excess > 0 && price.rate === null)
        ? null
        : excess === 0
          ? 0
          : money(decimalProduct(excess, price.rate!));
    const difference = expected !== null && expected > 0 ? excess! / expected : null;
    // The warning uses the company average. Savings use the lowest comparable intensity.
    const flaggedDifference = isAboveCompanyReference(row) ? row.difference : null;
    return {
      ...price,
      ...row,
      amount,
      expected,
      excess,
      saving,
      comparable,
      difference,
      flaggedDifference,
      whole: closed && !!row.measured?.whole,
    };
  });
  const missingPrice = rows.some((r) => r.excess !== null && r.excess >= 1e-9 && r.rate === null);
  return {
    metric,
    scale,
    rows,
    period: result.period,
    reference,
    leader,
    // A real zero prevents a meaningful savings target for this entire cohort.
    stationarySite:
      result.peers.length >= 2
        ? result.peers.find((peer) => peer.intensity === 0)?.site
        : undefined,
    missingPrice,
    complete: rows.length > 0 && rows.every((r) => r.saving !== null && r.whole),
    total: missingPrice ? null : sumKnown(rows.map((r) => r.saving)),
  };
}
export function inventoryValue(amount: number, price: number | null) {
  if (amount === 0) return 0;
  return price === null ? null : money(decimalProduct(amount, price));
}

function materialReport(
  sites: ComparisonSite[],
  metric: ComparisonMetric,
  points: Sample[],
  month: string,
  closed: boolean,
) {
  const { stocks, conflicts, groups } = stockComparisonGroups(sites, points, month, metric);
  const comparisons = new Map(
    groups.flatMap(({ unit, members, usage }) => {
      const tariff = unit === metric.unit ? metric.tariff : metric.pastPrices?.[unit];
      const priced = pricedSites(members, (id) => branchPrice(tariff, id));
      const measured = new Map(usage.rows.map((row) => [row.site.id, row]));
      return priced.map(
        (price) =>
          [price.site.id, { unit, usage, price, row: measured.get(price.site.id)! }] as const,
      );
    }),
  );
  const rows = sites.map((site) => {
    const { unit, usage, price, row } = comparisons.get(site.id)!;
    const { leader } = usage;
    const conflict = conflicts.has(price.site.id);
    const period = conflict ? null : row.measured;
    // A common comparison may end earlier than the site's latest count.
    // Use this site's own full interval for stock reach, not its peers' cutoff.
    const own = conflict ? null : (row.original ?? period);
    const elapsed = own
      ? (readingMillis(own.last.recorded_at) - readingMillis(own.first.recorded_at)) / 86400000
      : 0;
    const stock = stocks.get(price.site.id);
    const amount = period?.amount ?? null;
    const reachAmount = own && elapsed > 0 ? own.amount : null;
    // Only the units still needed at the benchmark can also benefit from a cheaper price.
    const excess =
      leader && usage.peers.includes(row) && amount !== null
        ? Math.max(0, usageGap(amount, row.size, leader.measured!.amount, leader.size))
        : null;
    const expected = amount !== null && excess !== null ? decimalSum([amount, -excess]) : null;
    const remaining = expected ?? amount;
    // Round the combined difference once. Allocate any residual cent to the
    // price component so that the two dashboard entries add up to this total.
    const rawUsage =
      excess !== null && price.rate !== null ? decimalProduct(excess, price.rate) : null;
    const rawPrice =
      remaining !== null && price.delta !== null ? decimalProduct(remaining, price.delta) : null;
    const saving =
      rawUsage === null && rawPrice === null
        ? null
        : money(decimalSum([rawUsage ?? 0, rawPrice ?? 0]));
    const consumption = rawUsage === null ? null : money(rawUsage);
    const purchase =
      rawPrice === null || saving === null ? null : decimalSum([saving, -(consumption ?? 0)]);
    const reach =
      stock?.value === 0 ? 0 : stock && reachAmount ? (stock.value * elapsed) / reachAmount : null;
    return {
      ...price,
      unit,
      leader,
      reason: row.reason,
      stock,
      conflict,
      measured: period,
      flaggedDifference: isAboveCompanyReference(row) ? row.difference : null,
      size: row.size,
      expected,
      remaining,
      excess,
      consumption,
      purchase,
      unrounded:
        rawUsage !== null && rawPrice !== null && purchase !== money(rawPrice)
          ? { consumption: rawUsage, purchase: rawPrice }
          : null,
      days: elapsed,
      reachAmount,
      amount,
      saving,
      reach,
      whole: closed && !!period?.whole,
    };
  });
  const missingPrice = rows.some((r) => r.amount !== null && r.rate === null);
  return {
    metric,
    unit: groups.length === 1 ? groups[0]!.unit : null,
    leader: groups.length === 1 ? groups[0]!.usage.leader : null,
    rows,
    missingPrice,
    total: missingPrice ? null : sumKnown(rows.map((r) => r.saving)),
    complete: rows.every(
      (r) => r.whole && r.saving !== null && r.expected !== null && r.purchase !== null,
    ),
  };
}
export type MeterReport = ReturnType<typeof meterReport>;
export type MaterialReport = ReturnType<typeof materialReport>;
export type MonthlyReport = ReturnType<typeof savingsReports>[number];
export function savingsReports(
  settings: Settings,
  readings: SavingsReading[],
  months: string[],
  today: string,
) {
  if (settings.currentMonth || settings.closedMonths) {
    return months.map(
      (month) =>
        monthlyReportsV1(
          settingsForMonth(settings, month),
          readingsForMonth(settings, month, readings),
          [month],
          today,
        )[0]!,
    );
  }
  return monthlyReportsV1(settings, readings, months, today);
}

// Archive version 1. Keep this calculation reproducible for existing closes.
function monthlyReportsV1(
  settings: Settings,
  readings: SavingsReading[],
  months: string[],
  today: string,
) {
  const groups = new Map<string, Sample[]>();
  // The comparison windows include neighbouring months. Only count actual
  // observations in this month when deciding whether a category was dormant.
  const observed = new Set<string>();
  const sites = new Set(settings.sites.map((site) => site.id));
  function add(key: string, point: Sample) {
    const list = groups.get(key) ?? [];
    list.push(point);
    groups.set(key, list);
  }
  for (const point of readings) {
    const time = new Date(point.recorded_at);
    if (!Number.isFinite(time.getTime())) continue;
    const day = savingsDay(time);
    if (day > today) continue;
    const month = day.slice(0, 7);
    const id = point.material_id ?? point.reading_type;
    if (sites.has(point.branch_id)) observed.add(month + id);
    if (!point.material_id) add(id, point);
    add(month + id, point);
    // Keep the preceding month's readings available for a missed boundary.
    add(monthDay(month, 1, 1).slice(0, 7) + id, point);
    if (day.endsWith("-01") && !point.material_id)
      add(monthDay(month, -1, 1).slice(0, 7) + id, point);
  }
  const articles = settings.metrics.filter((m) => !isMeterMetric(m));
  return months.map((month) => {
    const closed = month < today.slice(0, 7);
    const meter = (id: string) => {
      // Check the opening value even after a gap, without charging the gap to this month.
      const window = groups.get(month + id) ?? [];
      const prior = priorMeterReadings(groups.get(id) ?? [], month);
      return meterReport(
        settings,
        settings.metrics.find((m) => m.id === id)!,
        [...new Set([...prior, ...window])],
        month,
        closed,
      );
    };
    const strom = meter("strom"),
      wasser = meter("wasser");
    const materials = articles.map((metric) =>
      materialReport(settings.sites, metric, groups.get(month + metric.id) ?? [], month, closed),
    );
    const materialMissing = materials.some((m) => m.missingPrice);
    const missingPrice = strom.missingPrice || wasser.missingPrice || materialMissing;
    const values = [
      strom.total,
      wasser.total,
      materialMissing ? null : sumKnown(materials.map((m) => m.total)),
    ];
    const total = missingPrice ? null : sumKnown(values);
    // A single, conflicting or decreasing reading is still evidence of an
    // incomplete category, even if it produced no measurable interval.
    const complete =
      closed &&
      total !== null &&
      [strom, wasser, ...materials].every(
        (m) =>
          m.complete || (!observed.has(month + m.metric.id) && m.rows.every((r) => !r.measured)),
      );
    return { month, strom, wasser, materials, values, total, closed, complete, missingPrice };
  });
}
export function peakSavingsDetail(reports: MonthlyReport[]) {
  let highest = 0;
  let peak: { month: string; metricId: string } | undefined;
  for (const report of reports) {
    for (const [index, amount] of report.values.entries()) {
      if (amount === null || amount <= highest) continue;
      const metric =
        index === 0
          ? report.strom.metric
          : index === 1
            ? report.wasser.metric
            : report.materials.reduce<MaterialReport | undefined>(
                (best, article) => ((article.total ?? 0) > (best?.total ?? 0) ? article : best),
                undefined,
              )?.metric;
      if (metric) {
        highest = amount;
        peak = { month: report.month, metricId: metric.id };
      }
    }
  }
  return peak;
}
function categoryTotals(reports: MonthlyReport[]) {
  // A priced zero in one month cannot fill a missing tariff in another.
  const missing = [
    reports.some((r) => r.strom.missingPrice),
    reports.some((r) => r.wasser.missingPrice),
    reports.some((r) => r.materials.some((m) => m.missingPrice)),
  ];
  return missing.map((unknown, index) =>
    unknown ? null : sumKnown(reports.map((r) => r.values[index] ?? null)),
  );
}

export function overview(reports: MonthlyReport[]) {
  const totals = categoryTotals(reports);
  // One finished calendar month with a known amount unlocks the projection.
  // Then use every displayed monthly amount, including the current month and real zeros.
  const priced = reports.filter((r) => r.total !== null);
  const basis = priced.some((r) => r.closed) ? priced : [];
  const annualTotals = categoryTotals(basis);
  const annualBase = sumKnown(basis.map((r) => r.total));
  return {
    totals,
    total: reports.some((r) => r.missingPrice) ? null : sumKnown(totals),
    annualBase,
    annualTotals,
    annualMonths: basis.map((r) => r.month),
    annualCount: basis.length,
    annual: annualBase === null ? null : money((annualBase * 12) / basis.length),
  };
}
