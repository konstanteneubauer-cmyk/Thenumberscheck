import { countedUnit } from "./material-unit";
import { readingMillis } from "./reading-time";

type Observation = { recorded_at: string; value: number | string; unit: string };

// Null means two different readings at the latest instant, never a zero or an
// invitation to fall back to an older count. Only a strictly later reading
// supersedes a conflict. The caller chooses the grouping (article or branch).
export type StockLevel<T> = { time: number; reading: T | null };

export function recordLevel<T extends Observation>(
  levels: Map<string, StockLevel<T>>,
  key: string,
  reading: T,
) {
  const time = readingMillis(reading.recorded_at);
  if (!Number.isFinite(time)) return;
  const before = levels.get(key);
  if (!before || time > before.time) levels.set(key, { time, reading });
  else if (
    time === before.time &&
    before.reading &&
    (Number(reading.value) !== Number(before.reading.value) ||
      countedUnit(1, reading.unit) !== countedUnit(1, before.reading.unit))
  ) {
    before.reading = null;
  }
}
