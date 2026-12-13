import { savingsDay } from "./savings";

type ReadingPlan = {
  weekday: number;
  strom: boolean;
  wasser: boolean;
  materials: readonly { id: string; label: string }[];
};

type Dated = { recorded_at: string };
type WeeklySource = {
  points: readonly (Dated & { branch_id: string; reading_type: string })[];
  stocks: ReadonlyMap<string, ReadonlyMap<string, Dated>>;
};

function lastReadingDay(today: string, weekday: number) {
  // today is already a Berlin calendar date. Avoid elapsed hours across DST changes.
  const day = new Date(today + "T00:00:00Z");
  day.setUTCDate(day.getUTCDate() - ((day.getUTCDay() + 7 - weekday) % 7));
  return day.toISOString().slice(0, 10);
}

function statusFor(required: number, missing: number, pastDue: boolean) {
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

  // The dashboard loads both months for meters and the last stock count through
  // today for each article. Both include weeks spanning a month or year boundary.
  const electricity = new Set<string>();
  const water = new Set<string>();
  for (const point of source.points) {
    if (point.reading_type === "strom" && inPeriod(point)) electricity.add(point.branch_id);
    if (point.reading_type === "wasser" && inPeriod(point)) water.add(point.branch_id);
  }

  const total = plan.materials.length;
  const required = Number(plan.strom) + Number(plan.wasser) + total;
  const rows = sites.map(({ id, name }) => {
    const strom = plan.strom ? electricity.has(id) : null;
    const wasser = plan.wasser ? water.has(id) : null;
    const stocks = source.stocks.get(id);
    // Zero is a valid count. Multiple readings of the same article count once.
    const outstanding = plan.materials.filter((item) => !inPeriod(stocks?.get(item.id)));
    const missing = [
      ...(strom === false ? ["Strom"] : []),
      ...(wasser === false ? ["Wasser"] : []),
      ...outstanding.map((item) => item.label),
    ];
    return {
      id, name, strom, wasser, missing,
      counted: total - outstanding.length,
      status: statusFor(required, missing.length, today > due),
    };
  });
  return { due, total, rows };
}
