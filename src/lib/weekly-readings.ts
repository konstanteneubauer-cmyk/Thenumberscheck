import { recordsAtSite, type SiteUsage } from "./cleaning-sites";
import { readingMillis } from "./reading-time";
import type { SavingsReading } from "./savings-overview";
import { countedUnit } from "./material-unit";
import { recordLevel, type StockLevel } from "./stock-levels";
import { savingsDay, type Meter } from "./savings";

type ReadingPlan = {
  weekday: number;
  strom: boolean;
  wasser: boolean;
  materials: readonly { id: string; label: string; unit: string }[];
};

type WeeklySource = {
  points: readonly SavingsReading[];
  stocks: ReadonlyMap<string, ReadonlyMap<string, StockLevel<{ unit: string }>>>;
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
  sites: readonly ({ id: string; name: string } & SiteUsage)[],
  plan: ReadingPlan,
  source: WeeklySource,
  today: string,
) {
  const now = new Date();
  const through = today === savingsDay(now) ? now.getTime() : Infinity;
  const due = lastReadingDay(today, plan.weekday);
  const stockCounts = new Map<string, Map<string, StockLevel<SavingsReading>>>();
  const active = new Set(plan.materials.map((item) => item.id));
  const meters = new Map<string, Record<Meter, MeterSeries>>();
  for (const point of source.points) {
    const type = point.reading_type;
    const time = readingMillis(point.recorded_at);
    if (!Number.isFinite(time) || time > through) continue;
    if (type === "betriebsmittel" && point.material_id && active.has(point.material_id)) {
      const day = savingsDay(new Date(time));
      if (day < due || day > today) continue;
      const key = point.branch_id + ":" + point.material_id;
      const series = stockCounts.get(key) ?? new Map<string, StockLevel<SavingsReading>>();
      recordLevel(series, String(time), point);
      stockCounts.set(key, series);
      continue;
    }
    if (type !== "strom" && type !== "wasser") continue;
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
  const rows = sites
    .filter((location) => location.cleaningSite?.kind !== "customer")
    .map((location) => {
      const { id, name } = location;
      const powerDue = plan.strom && recordsAtSite(location, "strom");
      const waterDue = plan.wasser && recordsAtSite(location, "wasser");
      const required = Number(powerDue) + Number(waterDue) + total;
      const site = meters.get(id);
      const electricity = checkMeter(site?.strom ?? new Map(), due, today);
      const water = checkMeter(site?.wasser ?? new Map(), due, today);
      const strom = powerDue ? electricity.received : null;
      const wasser = waterDue ? water.received : null;
      const stocks = source.stocks.get(id);
      const conflicts = new Map<string, string>();
      const changedUnits = new Map<string, string>();
      const outstanding = plan.materials.filter((item) => {
        const level = stocks?.get(item.id);
        const day = level && level.time <= through && savingsDay(new Date(level.time));
        if (day && day <= today && level?.reading === null) conflicts.set(item.id, day);
        // A newer reading resolves the current balance, not a conflict earlier in this week.
        for (const count of stockCounts.get(id + ":" + item.id)?.values() ?? []) {
          if (count.reading !== null) continue;
          const issueDay = savingsDay(new Date(count.time));
          if (issueDay > (conflicts.get(item.id) ?? "")) conflicts.set(item.id, issueDay);
        }
        if (!day || day < due || day > today || !level?.reading) return true;
        if (countedUnit(1, level.reading.unit) !== countedUnit(1, item.unit)) {
          changedUnits.set(item.id, level.reading.unit);
          return true;
        }
        return false;
      });
      const issues = {
        strom: powerDue ? electricity.issues : [],
        wasser: waterDue ? water.issues : [],
        stocks: conflicts,
      };
      const review = {
        strom: plan.strom && issues.strom.some((issue) => issue.day >= due),
        wasser: plan.wasser && issues.wasser.some((issue) => issue.day >= due),
        stocks: [...conflicts.values()].some((day) => day >= due),
      };
      const missing = [
        ...(strom === false ? ["Strom"] : []),
        ...(wasser === false ? ["Wasser"] : []),
        ...outstanding.map((item) => {
          if ((conflicts.get(item.id) ?? "") >= due) return item.label + " prüfen";
          const previous = changedUnits.get(item.id);
          return previous
            ? `${item.label} (bisher ${previous}, jetzt in ${item.unit} erneut zählen)`
            : item.label;
        }),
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
        status: statusFor(
          required,
          missing.length,
          today > due,
          review.strom || review.wasser || review.stocks,
        ),
      };
    });
  return { due, total, rows };
}
