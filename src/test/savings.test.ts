import { expect, it } from "vitest";
import { compareSavings } from "../lib/savings";

const sites = [{ id: "a", name: "Nord", area_sqm: 100 }, { id: "b", name: "Süd", area_sqm: 200 }];
function point(branch_id: string, date: string, value: number) {
  return { branch_id, reading_type: "strom", unit: "kWh", recorded_at: date + "T12:00:00Z", value };
}
const points = [point("a", "2026-11-30", 100), point("a", "2026-12-02", 140),
  point("b", "2026-11-30", 300), point("b", "2026-12-02", 340)];

it("normalises meter differences by floor area and interval length", () => {
  const rows = compareSavings(sites, points, "2026-12");
  expect(rows).toHaveLength(2);
  expect(rows[0]?.branch.id).toBe("a");
  expect(rows[0]?.potential).toBeCloseTo(10);
  expect(rows[1]?.potential).toBe(0);
});

it("requires comparable dates, valid areas and increasing meter readings", () => {
  for (const replacement of [point("b", "2026-12-01", 340), point("b", "2026-12-02", 290)]) {
    expect(compareSavings(sites, [...points.slice(0,3), replacement], "2026-12")).toEqual([]);
  }
  expect(compareSavings(sites.map(s => ({ ...s, area_sqm: null })), points, "2026-12")).toEqual([]);
  expect(compareSavings(sites, points, "2026-11")).toEqual([]);
});
