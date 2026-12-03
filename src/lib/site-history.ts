import { savingsDay } from "./savings";
import {
  compareSites,
  monthDay,
  type ComparisonMetric,
  type ComparisonSite,
  type Sample,
} from "./site-comparison";

export function historyMonths(last: string) {
  return [-2, -1, 0].map((offset) => monthDay(last, offset, 1).slice(0, 7));
}

export function meterMonth(
  sites: ComparisonSite[],
  samples: Sample[],
  month: string,
  metric: ComparisonMetric,
) {
  const result = compareSites(sites, samples, month, metric);
  // A partial interval is useful as a reading, but it does not represent a calendar month.
  return new Map(
    result.rows.map((row) => [
      row.site.id,
      {
        measured: row.measured?.whole ? row.measured : null,
        difference: result.period?.whole ? row.difference : null,
        reference: result.period?.whole && row.difference !== null ? result.reference : null,
        peers: result.period?.whole ? result.peers.length : 0,
        size: row.size,
      },
    ]),
  );
}

export function stockMonth(samples: Sample[], month: string, unit: string) {
  const latest = new Map<string, { sample: Sample; time: number; conflict: boolean }>();
  for (const sample of samples) {
    const time = Date.parse(sample.recorded_at);
    if (!Number.isFinite(time) || savingsDay(new Date(time)).slice(0, 7) !== month) continue;
    const before = latest.get(sample.branch_id);
    if (!before || time > before.time)
      latest.set(sample.branch_id, { sample, time, conflict: false });
    else if (
      time === before.time &&
      (sample.value !== before.sample.value || sample.unit !== before.sample.unit)
    )
      before.conflict = true;
  }
  return new Map(
    [...latest].flatMap(([id, { sample, conflict }]) =>
      !conflict && sample.unit === unit && Number.isFinite(sample.value) && sample.value >= 0
        ? [[id, sample] as const]
        : [],
    ),
  );
}

export function observedMean(values: (number | null)[]) {
  const observed = values.filter((x): x is number => x !== null);
  return {
    value: observed.length ? observed.reduce((sum, n) => sum + n, 0) / observed.length : null,
    count: observed.length,
  };
}
