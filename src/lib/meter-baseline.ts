import { savingsDay } from "./savings";
import { monthDay, type Sample } from "./site-comparison";

// A location can read again on several days after the shared closing balance.
// Keep all checkpoints from the previous month, plus the last two reading days
// across any gap for validation. Preserve all ties on those dates.
export function priorMeterReadings(samples: Sample[], month: string): Sample[] {
  const priorMonth = monthDay(month, -1, 1);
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
    if (site.size > 2) {
      const oldest = [...site.keys()].sort()[0]!;
      if (oldest < priorMonth) site.delete(oldest);
    }
    prior.set(sample.branch_id, site);
  }
  return [...prior.values()].flatMap((site) =>
    [...site.values()].flatMap((batch) => [...batch.values()]),
  );
}
