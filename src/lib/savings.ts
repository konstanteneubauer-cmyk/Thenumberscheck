export type Meter = "strom" | "wasser";
export type SavingBranch = { id: string; name: string; area_sqm: number | null };
export type MeterPoint = { branch_id: string; reading_type: string; unit: string; recorded_at: string; value: number };
const dayMs = 86_400_000;
const dateFormat = new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Berlin" });
export const meterUnit = { strom: "kWh", wasser: "m³" } as const;

export function savingsDay(date: Date) {
  return dateFormat.format(date);
}

type Interval = { branch: SavingBranch; meter: Meter; from: string; to: string; amount: number; intensity: number; days: number; area: number };

// Compare actual meter intervals with matching calendar dates. Daily rates account
// for different reading times. Each branch contributes once to a comparison.
export function compareSavings(branches: SavingBranch[], readings: MeterPoint[], month: string) {
  const sites = new Map(branches.map(b => [b.id, b]));
  const series = new Map<string, MeterPoint[]>();
  for (const point of readings) {
    if (!sites.has(point.branch_id) || !(point.reading_type === "strom" || point.reading_type === "wasser")) continue;
    const key = point.branch_id + ":" + point.reading_type;
    const list = series.get(key) ?? [];
    list.push(point);
    series.set(key, list);
  }
  const groups = new Map<string, Interval[]>();
  for (const points of series.values()) {
    points.sort((a, b) => Date.parse(a.recorded_at) - Date.parse(b.recorded_at));
    const branch = sites.get(points[0]!.branch_id)!;
    const area = branch.area_sqm;
    if (!area || area <= 0) continue;
    const meter = points[0]!.reading_type as Meter;
    for (let i = 1; i < points.length; i++) {
      const first = points[i - 1]!, last = points[i]!;
      const start = new Date(first.recorded_at), end = new Date(last.recorded_at);
      const days = (+end - +start) / dayMs;
      if (!(days >= 1) || first.unit !== meterUnit[meter] || last.unit !== meterUnit[meter]) continue;
      if (points[i-2]?.recorded_at === first.recorded_at || points[i+1]?.recorded_at === last.recorded_at) continue;
      const amount = last.value - first.value;
      if (!(amount > 0) || first.value < 0) continue;
      const from = savingsDay(start), to = savingsDay(end);
      if (!to.startsWith(month)) continue;
      const key = [meter, from, to].join(":");
      const list = groups.get(key) ?? [];
      list.push({ branch, meter, from, to, days, area, amount, intensity: amount / days / area });
      groups.set(key, list);
    }
  }
  const results = [];
  for (const entries of groups.values()) {
    if (entries.length < 2) continue;
    const sorted = entries.map(e => e.intensity).sort((a,b) => a-b);
    const mid = Math.floor(sorted.length / 2);
    const median = sorted.length % 2 ? sorted[mid]! : (sorted[mid-1]! + sorted[mid]!) / 2;
    for (const entry of entries) {
      results.push({ ...entry, peers: entries.length, relative: entry.intensity / median - 1,
        potential: Math.max(0, entry.amount - median * entry.days * entry.area) });
    }
  }
  return results.sort((a,b) => b.to.localeCompare(a.to) || b.relative-a.relative || a.branch.name.localeCompare(b.branch.name, "de"));
}
