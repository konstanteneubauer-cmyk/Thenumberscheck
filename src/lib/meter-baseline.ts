import { savingsDay } from "./savings";
import type { Sample } from "./site-comparison";

// Keep the last reading day, including earlier shared checkpoints. The
// preceding reading day validates the opening even if several additional
// readings came in later that day. Preserve all ties on both dates.
export function priorMeterReadings(samples: Sample[], month: string): Sample[] {
  const prior = new Map<string, Map<string, Map<string, Sample>>>();
  for (const sample of samples) {
    const time = Date.parse(sample.recorded_at);
    if (!Number.isFinite(time)) continue;
    const day = savingsDay(new Date(time));
    if (day.slice(0, 7) >= month) continue;
    const site = prior.get(sample.branch_id) ?? new Map<string, Map<string, Sample>>();
    const batch = site.get(day) ?? new Map<string, Sample>();
    batch.set(sample.id, sample);
    site.set(day, batch);
    if (site.size > 2) site.delete([...site.keys()].sort()[0]!);
    prior.set(sample.branch_id, site);
  }
  return [...prior.values()].flatMap((site) =>
    [...site.values()].flatMap((batch) => [...batch.values()]),
  );
}
