import { normalizeRegions, type CompanyRegion } from "./company-regions";
import { money, pricedSites, sumKnown } from "./savings-overview";
import {
  compareSites,
  type ComparisonMetric,
  type ComparisonSite,
  type Sample,
} from "./site-comparison";
import { branchPrice, priceNumber, sitePrice, type UtilityPrices } from "./utility-prices";

export type ComparisonRegion = { name: string; sites: ComparisonSite[] };

export function comparisonRegions(
  plan: CompanyRegion[] | undefined,
  sites: ComparisonSite[],
): ComparisonRegion[] {
  const byId = new Map(sites.map((site) => [site.id, site]));
  return normalizeRegions(plan, sites).map(({ name, branchIds }) => ({
    name,
    sites: branchIds.map((id) => byId.get(id)!),
  }));
}

export function regionalMeter(
  regions: ComparisonRegion[],
  focus: string,
  metric: ComparisonMetric,
  month: string,
  samples: Sample[],
  prices: UtilityPrices | undefined,
) {
  // Use the same calendar boundaries, meter checks and date cohort as the site history.
  const result = compareSites(
    regions.flatMap((r) => r.sites),
    samples,
    month,
    metric,
  );
  const byId = new Map(result.rows.map((row) => [row.site.id, row]));
  const scale = metric.id === "wasser" ? 1000 : 1;
  const groups = regions
    .map((region) => {
      const rows = region.sites.map((site) => byId.get(site.id)!);
      // Keep zero consumption in the site's details, but exclude the
      // stationary meter and its floor area/capacity from the regional rate.
      const valid = rows.filter((row) => !row.reason && row.intensity !== 0);
      const size = valid.reduce((sum, row) => sum + row.size, 0);
      const amount = valid.reduce((sum, row) => sum + row.measured!.amount / scale, 0);
      return {
        ...region,
        rows,
        size,
        amount,
        count: valid.length,
        rate: size > 0 ? amount / size : null,
      };
    })
    .sort((a, b) => (b.rate ?? -1) - (a.rate ?? -1));

  const selected = groups.find((group) => group.name === focus) ?? groups[0];
  const other = groups.filter((group) => group !== selected && group.rate !== null).at(-1);
  // Even a single stationary meter can dilute a non-zero regional average.
  // Show observations but require the same usable cohort as the site benchmark.
  const stationary = result.peers.filter((row) => row.intensity === 0).map((row) => row.site.name);
  const reference = result.leader && other?.rate && other.rate > 0 ? other.rate : null;
  const difference =
    reference !== null && selected?.rate != null ? selected.rate / reference - 1 : null;
  const details = (selected?.rows ?? [])
    .map((row) => {
      const amount = row.reason ? null : row.measured!.amount / scale;
      const rate = amount === null ? null : amount / row.size;
      const price = priceNumber(sitePrice(prices, metric.id, row.site.id));
      const gap = reference === null || amount === null ? null : amount - row.size * reference;
      const excess = gap === null ? null : gap < 1e-9 ? 0 : gap;
      const cost =
        excess === 0 ? 0 : price === null || excess === null ? null : money(excess * price);
      return { ...row, amount, rate, price, excess, cost };
    })
    .sort((a, b) => (b.cost ?? -1) - (a.cost ?? -1) || (b.excess ?? -1) - (a.excess ?? -1));

  const missingPrice = details.some((row) => row.excess !== null && row.cost === null);
  return {
    period: result.period,
    stationary,
    groups,
    selected,
    other,
    reference,
    difference,
    details,
    missingPrice,
    potential: missingPrice ? null : sumKnown(details.map((row) => row.cost)),
  };
}

export function regionalPrices(
  regions: ComparisonRegion[],
  focus: string,
  metric: ComparisonMetric,
  quantity: number,
) {
  // The benchmark stays the same when focusing on a single region, even a one-site region.
  const prices = pricedSites(
    regions.flatMap((r) => r.sites),
    (id) => branchPrice(metric.tariff, id),
  );
  const byId = new Map(prices.map((price) => [price.site.id, price]));
  const best = prices[0]?.best;
  const groups = regions
    .filter((region) => !focus || region.name === focus)
    .map((region) => {
      const rows = region.sites
        .map((site) => {
          const row = byId.get(site.id)!;
          const current = row.rate === null ? null : money(row.rate * quantity);
          const target = current === null || !best ? null : money(best.rate * quantity);
          const saving = current === null || target === null ? null : money(current - target);
          return { ...row, current, target, saving };
        })
        .sort((a, b) => (b.rate ?? -1) - (a.rate ?? -1));
      return { ...region, rows, saving: sumKnown(rows.map((row) => row.saving)) };
    });
  const rows = groups.flatMap((group) => group.rows);
  const known = rows.filter((row) => row.rate !== null);
  return {
    groups,
    best,
    known: known.length,
    missing: rows.length - known.length,
    maximum: Math.max(0, ...known.map((row) => row.rate!)),
    current: sumKnown(known.map((row) => row.current)),
    target: sumKnown(known.map((row) => row.target)),
    saving: sumKnown(known.map((row) => row.saving)),
  };
}
