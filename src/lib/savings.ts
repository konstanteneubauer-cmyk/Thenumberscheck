export type Meter = "strom" | "wasser";
export type SavingBranch = { id: string; name: string; area_sqm: number | null };
export type MeterPoint = {
  branch_id: string;
  reading_type: string;
  unit: string;
  recorded_at: string;
  value: number;
};
const dayMs = 86_400_000;
const dateFormat = new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Berlin" });
export const meterUnit = { strom: "kWh", wasser: "m³" } as const;

export function savingsDay(date: Date) {
  return dateFormat.format(date);
}

export function savingsMonthWindow(month: string) {
  const firstDay = new Date(`${month}-01T00:00:00Z`);
  const nextMonth = new Date(firstDay);
  nextMonth.setUTCMonth(nextMonth.getUTCMonth() + 1);
  // Query a UTC buffer; the exact boundaries are matched by Berlin calendar date.
  return {
    from: firstDay.toISOString().slice(0, 10),
    to: nextMonth.toISOString().slice(0, 10),
    queryFrom: new Date(+firstDay - dayMs).toISOString(),
    queryUntil: new Date(+nextMonth + dayMs).toISOString(),
  };
}

type Interval = {
  branch: SavingBranch;
  meter: Meter;
  from: string;
  to: string;
  amount: number;
  intensity: number;
  days: number;
  area: number;
};

// Compare complete calendar months, not the month of the closing reading.
export function compareSavings(branches: SavingBranch[], readings: MeterPoint[], month: string) {
  const { from, to } = savingsMonthWindow(month);
  const sites = new Map(branches.map((b) => [b.id, b]));
  const series = new Map<string, MeterPoint[]>();
  for (const point of readings) {
    if (
      !sites.has(point.branch_id) ||
      !(point.reading_type === "strom" || point.reading_type === "wasser")
    )
      continue;
    const key = point.branch_id + ":" + point.reading_type;
    const list = series.get(key) ?? [];
    list.push(point);
    series.set(key, list);
  }
  const groups = new Map<string, Interval[]>();
  for (const points of series.values()) {
    const branch = sites.get(points[0]!.branch_id)!;
    const area = branch.area_sqm;
    if (!area || area <= 0) continue;
    const meter = points[0]!.reading_type as Meter;
    const dated = points
      .flatMap((point) => {
        const timestamp = Date.parse(point.recorded_at);
        return Number.isFinite(timestamp)
          ? [{ ...point, timestamp, day: savingsDay(new Date(timestamp)) }]
          : [];
      })
      .sort((a, b) => a.timestamp - b.timestamp);
    const first = dated.filter((point) => point.day === from);
    const last = dated.filter((point) => point.day === to);
    // Multiple boundary readings are ambiguous. Don't guess which one to use.
    if (first.length !== 1 || last.length !== 1) continue;
    const start = first[0]!;
    const end = last[0]!;
    const window = dated.filter(
      (point) => point.timestamp >= start.timestamp && point.timestamp <= end.timestamp,
    );
    if (
      window.some((point, index) => {
        const previous = window[index - 1];
        return (
          !Number.isFinite(point.value) ||
          point.value < 0 ||
          point.unit !== meterUnit[meter] ||
          (previous && (point.timestamp === previous.timestamp || point.value < previous.value))
        );
      })
    )
      continue;
    const amount = end.value - start.value;
    if (!(amount > 0)) continue;
    const days = (end.timestamp - start.timestamp) / dayMs;
    const entries = groups.get(meter) ?? [];
    entries.push({ branch, meter, from, to, days, area, amount, intensity: amount / days / area });
    groups.set(meter, entries);
  }

  const results = [];
  for (const entries of groups.values()) {
    if (entries.length < 2) continue;
    const sorted = entries.map((e) => e.intensity).sort((a, b) => a - b);
    const mid = Math.floor(sorted.length / 2);
    const median = sorted.length % 2 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
    for (const entry of entries) {
      results.push({
        ...entry,
        peers: entries.length,
        relative: entry.intensity / median - 1,
        potential: Math.max(0, entry.amount - median * entry.days * entry.area),
      });
    }
  }
  return results.sort(
    (a, b) =>
      b.to.localeCompare(a.to) ||
      b.relative - a.relative ||
      a.branch.name.localeCompare(b.branch.name, "de"),
  );
}
