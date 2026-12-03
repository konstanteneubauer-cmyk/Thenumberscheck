import { meterUnit, type Meter } from "./savings";
import {
  compareSites,
  isAboveCompanyReference,
  type ComparisonMetric,
  type ComparisonSite,
  type Sample,
} from "./site-comparison";

type MeterMetric = ComparisonMetric & { id: Meter };

export function isMeterMetric(metric: ComparisonMetric): metric is MeterMetric {
  return metric.id === "strom" || metric.id === "wasser";
}

export function compareMeterSavings(
  sites: ComparisonSite[],
  samples: Sample[],
  month: string,
  metric: MeterMetric,
) {
  const { rows, peers, period, reference } = compareSites(sites, samples, month, metric);
  // A partial interval can help investigate a site, but is not a monthly estimate.
  const comparable = !!period?.whole && reference !== null;
  const unit = meterUnit[metric.id];
  const opportunities = comparable
    ? rows
        .filter(isAboveCompanyReference)
        .map((row) => ({
          site: row.site,
          from: period.from,
          to: period.to,
          difference: row.difference!,
          // Standortvergleich uses liters; tariffs are in euros per cubic meter.
          quantity: row.excess! / (metric.id === "wasser" ? 1000 : 1),
          unit,
        }))
        .sort((a, b) => b.quantity - a.quantity)
    : [];
  return { comparable, count: period?.whole ? peers.length : 0, opportunities };
}
