import { expect, it } from "vitest";
import { compareSavings, savingsMonthWindow } from "../lib/savings";

const sites = [
  { id: "a", name: "Nord", area_sqm: 100 },
  { id: "b", name: "Süd", area_sqm: 200 },
];
function point(branch_id: string, date: string, value: number) {
  return {
    branch_id,
    reading_type: "strom",
    unit: "kWh",
    recorded_at: date.includes("T") ? date : date + "T12:00:00Z",
    value,
  };
}
const points = [
  point("a", "2026-11-01", 100),
  point("a", "2026-12-01", 140),
  point("b", "2026-11-01", 300),
  point("b", "2026-12-01", 340),
];

it("normalises by floor area and attributes the closing reading to the consumed month", () => {
  const rows = compareSavings(sites, points, "2026-11");
  expect(rows).toHaveLength(2);
  expect(rows[0]).toMatchObject({
    branch: { id: "a" },
    from: "2026-11-01",
    to: "2026-12-01",
    amount: 40,
  });
  expect(rows[0]?.potential).toBeCloseTo(10);
  expect(rows[1]?.potential).toBe(0);
  expect(compareSavings(sites, points, "2026-12")).toEqual([]);
});

it("does not mistake a short interval for a monthly comparison", () => {
  expect(
    compareSavings(
      sites,
      [points[1]!, point("a", "2026-12-02", 180), points[3]!, point("b", "2026-12-02", 380)],
      "2026-12",
    ),
  ).toEqual([]);
});

it("requires unambiguous month boundaries, valid area and consistent meter readings", () => {
  for (const replacement of [point("b", "2026-12-02", 340), point("b", "2026-12-01", 290)]) {
    expect(compareSavings(sites, [...points.slice(0, 3), replacement], "2026-11")).toEqual([]);
  }
  expect(
    compareSavings(
      sites.map((s) => ({ ...s, area_sqm: null })),
      points,
      "2026-11",
    ),
  ).toEqual([]);
  expect(
    compareSavings(sites, [...points, point("b", "2026-12-01T10:00:00Z", 339)], "2026-11"),
  ).toEqual([]);
  expect(compareSavings(sites, [...points, point("b", "2026-11-15", 10)], "2026-11")).toEqual([]);
});

it("allows a consistent extra reading inside the selected month", () => {
  const actual = compareSavings(sites, [...points, point("b", "2026-11-15", 320)], "2026-11");
  expect(actual).toEqual(compareSavings(sites, points, "2026-11"));
});

it("includes Berlin midnight at both month boundaries, including year rollover", () => {
  const window = savingsMonthWindow("2026-12");
  expect(window).toEqual({
    from: "2026-12-01",
    to: "2027-01-01",
    queryFrom: "2026-11-30T00:00:00.000Z",
    queryUntil: "2027-01-02T00:00:00.000Z",
  });
  const result = compareSavings(
    sites,
    [
      point("a", "2026-11-30T23:00:00Z", 100),
      point("a", "2026-12-31T23:00:00Z", 140),
      point("b", "2026-11-30T23:00:00Z", 300),
      point("b", "2026-12-31T23:00:00Z", 340),
    ],
    "2026-12",
  );
  expect(result).toHaveLength(2);
  expect(result[0]).toMatchObject({ from: window.from, to: window.to, days: 31 });
});
