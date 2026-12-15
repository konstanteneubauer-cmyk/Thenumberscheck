import { savingsDay, type Meter } from "./savings";

type ReadingPlan = {
  weekday: number;
  strom: boolean;
  wasser: boolean;
  materials: readonly { id: string; label: string }[];
};

type Dated = { recorded_at: string };
type WeeklySource = {
  points: readonly (Dated & { branch_id: string; reading_type: string; value: number })[];
  stocks: ReadonlyMap<string, ReadonlyMap<string, Dated>>;
};

type MeterSeries = Map<number, Set<number>>;
type MeterIssue = {
  day: string;
  time: number;
  kind: "conflict" | "decrease";
  values: number[];
};

// Use the last unambiguous reading even if it predates the week or month.
// Check each instant once, irrespective of arrival order or identical copies.
function checkMeter(series: MeterSeries, due: string, today: string) {
  const issues: MeterIssue[] = [];
  let received = false;
  let previous: number | undefined;
  for (const [time, values] of [...series].sort(([a], [b]) => a - b)) {
    const day = savingsDay(new Date(time));
    if (day > today) break;
    if (day >= due) received = true;
    if (values.size > 1) {
      issues.push({ day, time, kind: "conflict", values: [...values] });
      previous = undefined;
      continue;
    }
    const [value] = values;
    if (previous !== undefined && value !== undefined && value < previous) {
      issues.push({ day, time, kind: "decrease", values: [previous, value] });
    }
    previous = value;
  }
  return { received, issues };
}

function lastReadingDay(today: string, weekday: number) {
  // today is already a Berlin calendar date. Avoid elapsed hours across DST changes.
  const day = new Date(today + "T00:00:00Z");
  day.setUTCDate(day.getUTCDate() - ((day.getUTCDay() + 7 - weekday) % 7));
  return day.toISOString().slice(0, 10);
}

function statusFor(required: number, missing: number, pastDue: boolean, review: boolean) {
  if (review) return "Prüfen";
  if (required === 0) return "Keine Vorgaben";
  if (missing === 0) return "Vollständig";
  if (missing < required) return "Teilweise";
  return pastDue ? "Überfällig" : "Offen";
}

export function weeklyReadings(
  sites: readonly { id: string; name: string }[],
  plan: ReadingPlan,
  source: WeeklySource,
  today: string,
) {
  const due = lastReadingDay(today, plan.weekday);
  function inPeriod(reading: Dated | undefined) {
    if (!reading) return false;
    const day = savingsDay(new Date(reading.recorded_at));
    return day >= due && day <= today;
  }

  const meters = new Map<string, Record<Meter, MeterSeries>>();
  for (const point of source.points) {
    const type = point.reading_type;
    if (type !== "strom" && type !== "wasser") continue;
    const time = Date.parse(point.recorded_at);
    if (!Number.isFinite(time)) continue;
    const site: Record<Meter, MeterSeries> = meters.get(point.branch_id) ?? {
      strom: new Map(),
      wasser: new Map(),
    };
    const values = site[type].get(time) ?? new Set<number>();
    values.add(point.value);
    site[type].set(time, values);
    meters.set(point.branch_id, site);
  }

  const total = plan.materials.length;
  const required = Number(plan.strom) + Number(plan.wasser) + total;
  const rows = sites.map(({ id, name }) => {
    const site = meters.get(id);
    const electricity = checkMeter(site?.strom ?? new Map(), due, today);
    const water = checkMeter(site?.wasser ?? new Map(), due, today);
    const strom = plan.strom ? electricity.received : null;
    const wasser = plan.wasser ? water.received : null;
    const issues = { strom: electricity.issues, wasser: water.issues };
    const review = {
      strom: plan.strom && issues.strom.some((issue) => issue.day >= due),
      wasser: plan.wasser && issues.wasser.some((issue) => issue.day >= due),
    };
    const stocks = source.stocks.get(id);
    // Zero is a valid count. Multiple readings of the same article count once.
    const outstanding = plan.materials.filter((item) => !inPeriod(stocks?.get(item.id)));
    const missing = [
      ...(strom === false ? ["Strom"] : []),
      ...(wasser === false ? ["Wasser"] : []),
      ...outstanding.map((item) => item.label),
    ];
    return {
      id,
      name,
      strom,
      wasser,
      missing,
      issues,
      review,
      counted: total - outstanding.length,
      status: statusFor(required, missing.length, today > due, review.strom || review.wasser),
    };
  });
  return { due, total, rows };
}
