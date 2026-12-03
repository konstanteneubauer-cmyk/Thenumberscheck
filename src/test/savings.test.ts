import { expect, it } from "vitest";
import { compareMeterSavings } from "../lib/meter-savings";
import { savingsMonthWindow } from "../lib/savings";
import { capacityBasis, compareSites } from "../lib/site-comparison";

const sites = [
  { id: "i", name: "Innenstadt", area: "100", counts: { seats: "20" } },
  { id: "n", name: "Nord", area: "200", counts: { seats: "60" } },
  { id: "w", name: "West", area: "250", counts: { seats: "40" } },
];
const strom = {
  id: "strom",
  label: "Strom",
  unit: "kWh",
  basis: { key: "area", label: "m²" },
} as const;
const wasser = {
  id: "wasser",
  label: "Wasser",
  unit: "Liter",
  basis: capacityBasis("Restaurant / Gastronomie", ""),
} as const;
function point(branch_id: string, recorded_at: string, value: number, unit = "kWh") {
  return { id: branch_id + recorded_at + value, branch_id, recorded_at, value, unit };
}
function month(
  amounts: number[],
  unit = "kWh",
  from = "2026-10-31T23:00:00Z",
  to = "2026-11-30T23:00:00Z",
) {
  return sites.flatMap(({ id }, index) => [
    point(id, from, 100, unit),
    point(id, to, 100 + amounts[index]!, unit),
  ]);
}
const electricity = (samples: ReturnType<typeof month>) =>
  compareMeterSavings(sites, samples, "2026-11", strom);

it("uses the identical weighted electricity comparison and the closing reading of the following month", () => {
  const points = month([70, 55, 65]);
  const comparison = compareSites(sites, points, "2026-11", strom);
  const result = electricity(points);
  expect(result).toMatchObject({ comparable: true, count: 3 });
  expect(result.opportunities).toHaveLength(1);
  const row = result.opportunities[0]!;
  expect(row).toMatchObject({ site: sites[0], unit: "kWh", from: "2026-11-01", to: "2026-12-01" });
  expect(row.difference).toBe(comparison.priority?.difference);
  expect(row.difference).toBeCloseTo(1.02631579);
  expect(row.quantity).toBeCloseTo(35.45454545);
  expect(row.quantity * 0.3).toBeCloseTo(10.63636);
  expect(compareMeterSavings(sites, points, "2026-12", strom).comparable).toBe(false);
  expect(electricity([...points, point("n", "2026-11-15T12:00:00Z", 120)])).toEqual(result);
});

it("uses water per seat rather than floor area and converts liters back to cubic meters for the tariff", () => {
  const points = month([13, 17, 10], "m³");
  const comparison = compareSites(sites, points, "2026-11", wasser);
  const result = compareMeterSavings(sites, points, "2026-11", wasser);
  expect(result.opportunities).toHaveLength(1);
  const row = result.opportunities[0]!;
  expect(row).toMatchObject({ site: sites[0], unit: "m³" });
  expect(row.difference).toBeCloseTo(0.95);
  expect(row.difference).toBe(comparison.priority?.difference);
  expect(row.quantity * 1000).toBe(comparison.priority?.excess);
  expect(row.quantity * 2.5).toBeCloseTo(15.83333);
});

it("does not price partial periods even when the site comparison shows a priority", () => {
  const points = month([70, 55, 65], "kWh", "2026-11-03T12:00:00Z", "2026-11-20T12:00:00Z");
  expect(compareSites(sites, points, "2026-11", strom).priority).not.toBeNull();
  expect(electricity(points)).toEqual({ comparable: false, count: 0, opportunities: [] });
});

it("does not estimate without three comparable sites, a valid basis, and consistent meter readings", () => {
  const points = month([70, 55, 65]);
  for (const data of [
    points.slice(0, 4),
    [...points, point("n", "2026-11-15T12:00:00Z", 10)],
    [...points, point("n", "2026-12-01T10:00:00Z", 154)],
    [...points, point("n", "2026-11-15T12:00:00Z", 120, "m³")],
  ]) {
    expect(electricity(data)).toEqual({ comparable: false, count: 2, opportunities: [] });
  }
  expect(
    compareMeterSavings(
      sites.map((s) => (s.id === "i" ? { ...s, counts: {} } : s)),
      month([13, 17, 10], "m³"),
      "2026-11",
      wasser,
    ),
  ).toMatchObject({ comparable: false, count: 2 });
});

it("distinguishes no estimate yet from a full month without a relevant deviation", () => {
  expect(electricity(month([0, 0, 0]))).toEqual({ comparable: true, count: 3, opportunities: [] });
  expect(electricity(month([21, 40, 50]))).toEqual({
    comparable: true,
    count: 3,
    opportunities: [],
  });
  expect(electricity(month([23, 40, 47])).opportunities[0]?.difference).toBeCloseTo(0.15);
});

it("includes Berlin midnight at both month boundaries, including year rollover", () => {
  expect(savingsMonthWindow("2026-12")).toEqual({
    from: "2026-12-01",
    to: "2027-01-01",
    queryFrom: "2026-11-30T00:00:00.000Z",
    queryUntil: "2027-01-02T00:00:00.000Z",
  });
  const result = compareMeterSavings(
    sites,
    month([70, 55, 65], "kWh", "2026-11-30T23:00:00Z", "2026-12-31T23:00:00Z"),
    "2026-12",
    strom,
  );
  expect(result.opportunities[0]).toMatchObject({ from: "2026-12-01", to: "2027-01-01" });
});
