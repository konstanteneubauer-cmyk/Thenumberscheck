import {
  compareSites,
  isAboveCompanyReference,
  monthDay,
  type ComparisonMetric,
  type ComparisonSite,
  type Sample,
} from "./site-comparison";
import { stockMonth, stockUnitForMonth } from "./site-history";
import { savingsDay } from "./savings";
import { branchPrice, priceNumber, sitePrice, type UtilityPrices } from "./utility-prices";
import { isMeterMetric } from "./meter-savings";

export type SavingsReading = Sample & { reading_type: string; material_id: string | null };
export type Settings = {
  sites: ComparisonSite[];
  metrics: ComparisonMetric[];
  prices?: UtilityPrices | undefined;
};
export function money(value: number) {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}
export function sumKnown(values: (number | null)[]) {
  const known = values.filter((v) => v !== null);
  return known.length ? money(known.reduce((a, b) => a + b, 0)) : null;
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
    delta: rate !== null && best ? rate - best.rate : null,
  }));
}
function lowestUsage(result: ReturnType<typeof compareSites>) {
  if (result.peers.length < 2) return null;
  return result.peers.reduce((best, row) => (row.intensity! < best.intensity! ? row : best));
}

function meterReport(
  settings: Settings,
  metric: ComparisonMetric,
  points: Sample[],
  month: string,
) {
  const scale = metric.id === "wasser" ? 1000 : 1;
  const { sites, prices } = settings;
  const within = compareSites(sites, points, month, metric, { withinCalendarMonth: true });
  const full = compareSites(sites, points, month, metric);
  // Match the history's first-to-last reading when the month ends on its last day.
  const lastDay = monthDay(month, 1, 0);
  const result =
    within.period?.to === lastDay &&
    within.period.from === month + "-01" &&
    within.peers.length >= 2
      ? within
      : full.period?.whole && full.peers.length >= 2
        ? full
        : within;
  const leader = lowestUsage(result);
  const reference = leader ? leader.intensity! / scale : null;
  const rows = pricedSites(sites, (id) => sitePrice(prices, metric.id, id)).map((price) => {
    const row = result.rows.find((r) => r.site.id === price.site.id)!;
    const amount = row.measured ? row.measured.amount / scale : null;
    const comparable = result.peers.includes(row) && reference !== null;
    const expected = comparable
      ? row.intensity === leader?.intensity
        ? amount
        : reference! * row.size
      : null;
    const excess = amount !== null && expected !== null ? Math.max(0, amount - expected) : null;
    const saving =
      excess === null
        ? null
        : excess < 1e-9
          ? 0
          : price.rate === null
            ? null
            : money(excess * price.rate);
    const difference = expected !== null && expected > 0 ? excess! / expected : null;
    // The warning uses the company average. Savings use the lowest comparable intensity.
    const flaggedDifference = isAboveCompanyReference(row) ? row.difference : null;
    return { ...price, ...row, amount, expected, excess, saving, comparable, difference, flaggedDifference };
  });
  return {
    metric,
    scale,
    rows,
    period: result.period,
    reference,
    leader,
    complete: rows.every(
      (r) =>
        r.saving !== null &&
        r.measured?.from === month + "-01" &&
        (r.measured.whole || r.measured.to === lastDay),
    ),
    total: rows.some((r) => r.saving !== null && (r.saving > 0 || r.rate !== null))
      ? sumKnown(rows.map((r) => r.saving))
      : null,
  };
}
function materialReport(
  sites: ComparisonSite[],
  metric: ComparisonMetric,
  points: Sample[],
  month: string,
) {
  const unit = stockUnitForMonth(points, month, metric);
  const tariff = unit === metric.unit ? metric.tariff : metric.pastPrices?.[unit];
  const usage = compareSites(
    sites,
    points,
    month,
    { ...metric, unit },
    { withinCalendarMonth: true },
  );
  const leader = lowestUsage(usage);
  const stocks = stockMonth(points, month, unit);
  const rows = pricedSites(sites, (id) => branchPrice(tariff, id)).map((price) => {
    const row = usage.rows.find((r) => r.site.id === price.site.id)!;
    const period = row.measured;
    const days = period ? (Date.parse(period.to) - Date.parse(period.from)) / 86400000 : 0;
    const stock = stocks.get(price.site.id);
    const amount = period && days > 0 ? period.amount : null;
    // Only the units still needed at the benchmark can also benefit from a cheaper price.
    const expected =
      leader && usage.peers.includes(row) && amount !== null
        ? Math.min(amount, leader.intensity! * row.size)
        : null;
    const remaining = expected ?? amount;
    const excess = amount !== null && expected !== null ? amount - expected : null;
    const consumption = excess !== null && price.rate !== null ? money(excess * price.rate) : null;
    const purchase =
      remaining !== null && price.delta !== null ? money(remaining * price.delta) : null;
    const saving = sumKnown([consumption, purchase]);
    const reach = stock?.value === 0 ? 0 : stock && amount ? (stock.value * days) / amount : null;
    return {
      ...price,
      stock,
      measured: period,
      flaggedDifference: isAboveCompanyReference(row) ? row.difference : null,
      size: row.size,
      expected,
      remaining,
      excess,
      consumption,
      purchase,
      days,
      amount,
      saving,
      reach,
      whole: period?.from === month + "-01" && period.to === monthDay(month, 1, 0),
    };
  });
  return {
    metric,
    unit,
    leader,
    rows,
    total: sumKnown(rows.map((r) => r.saving)),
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
  const groups = new Map<string, Sample[]>();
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
    add(month + id, point);
    if (day.endsWith("-01") && !point.material_id)
      add(monthDay(month, -1, 1).slice(0, 7) + id, point);
  }
  const articles = settings.metrics.filter((m) => !isMeterMetric(m));
  return months.map((month) => {
    const meter = (id: string) =>
      meterReport(
        settings,
        settings.metrics.find((m) => m.id === id)!,
        groups.get(month + id) ?? [],
        month,
      );
    const strom = meter("strom"),
      wasser = meter("wasser");
    const materials = articles.map((metric) =>
      materialReport(settings.sites, metric, groups.get(month + metric.id) ?? [], month),
    );
    const values = [strom.total, wasser.total, sumKnown(materials.map((m) => m.total))];
    const complete =
      month < today.slice(0, 7) &&
      strom.complete &&
      wasser.complete &&
      materials.every((m) => m.complete);
    return { month, strom, wasser, materials, values, total: sumKnown(values), complete };
  });
}
export function peakSavingsDetail(reports: MonthlyReport[]) {
  let highest = 0;
  let peak: { month: string; metricId: string } | undefined;
  for (const report of reports) {
    for (const [index, amount] of report.values.entries()) {
      if (amount === null || amount <= highest) continue;
      const metric = index === 0 ? report.strom.metric : index === 1 ? report.wasser.metric
        : report.materials.reduce<MaterialReport | undefined>((best, article) =>
            (article.total ?? 0) > (best?.total ?? 0) ? article : best, undefined)?.metric;
      if (metric) {
        highest = amount;
        peak = { month: report.month, metricId: metric.id };
      }
    }
  }
  return peak;
}
export function overview(reports: MonthlyReport[]) {
  const totals = [0, 1, 2].map((index) => sumKnown(reports.map((r) => r.values[index] ?? null)));
  const total = sumKnown(totals);
  return {
    totals,
    total,
    annual: total === null ? null : money((total * 12) / reports.length),
  };
}
