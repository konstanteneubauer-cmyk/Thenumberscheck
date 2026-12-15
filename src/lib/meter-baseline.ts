import { savingsDay } from "./savings";
import type { Sample } from "./site-comparison";

// The caller supplies one meter type. If the last reading before the month
// supplies the opening value, its predecessor validates that value. Keep
// every tie at either instant so ID order cannot resolve a contradiction.
export function priorMeterReadings(samples: Sample[], month: string): Sample[] {
  const prior = new Map<string, Map<number, Map<string, Sample>>>();
  for (const sample of samples) {
    const time = Date.parse(sample.recorded_at);
    if (!Number.isFinite(time) || savingsDay(new Date(time)).slice(0, 7) >= month) continue;
    const site = prior.get(sample.branch_id) ?? new Map<number, Map<string, Sample>>();
    const batch = site.get(time) ?? new Map<string, Sample>();
    batch.set(sample.id, sample);
    site.set(time, batch);
    if (site.size > 2) site.delete(Math.min(...site.keys()));
    prior.set(sample.branch_id, site);
  }
  return [...prior.values()].flatMap((site) =>
    [...site.values()].flatMap((batch) => [...batch.values()]),
  );
}
