import { expect, it } from "vitest";
import { historyMonths, meterMonth, observedMean, stockMonth } from "../lib/site-history";
import type { ComparisonMetric, Sample } from "../lib/site-comparison";

const sites = [
  { id: "i", name: "Innenstadt", area: "100", counts: { seats: "20" } },
  { id: "n", name: "Nord", area: "250", counts: { seats: "60" } },
  { id: "w", name: "West", area: "200", counts: { seats: "40" } },
];
const meter: ComparisonMetric = {
  id: "strom",
  label: "Strom",
  unit: "kWh",
  basis: { key: "area", label: "m²" },
};
function point(site: string, day: string, value: number, unit = "kWh"): Sample {
  return {
    id: site + day + value,
    branch_id: site,
    recorded_at: day + "T06:00:00+01:00",
    value,
    unit,
  };
}

it("uses three calendar months across year boundaries", () => {
  expect(historyMonths("2027-01")).toEqual(["2026-11", "2026-12", "2027-01"]);
});

it("gives a site's own mean across months and keeps the weighted company comparison separate", () => {
  const values = [
    [4, 20, 55, 125],
    [4, 10, 55, 110],
    [15, 30, 85, 150],
  ];
  const days = ["2026-09-01", "2026-10-01", "2026-11-01", "2026-12-01"];
  const samples = sites.flatMap((site, i) => days.map((d, k) => point(site.id, d, values[i]![k]!)));
  const result = historyMonths("2026-11").map((month) =>
    meterMonth(sites, samples, month, meter).get("i")!,
  );
  expect(result.map((r) => r.measured?.amount)).toEqual([16, 35, 70]);
  expect(observedMean(result.map((r) => r.measured?.amount ?? null))).toEqual({
    value: 121 / 3,
    count: 3,
  });
  expect(result[2]?.difference).toBeCloseTo(1.0263);
});

it("excludes incomplete months without confusing genuine zero with missing", () => {
  const sample = [point("i", "2026-11-01", 5), point("i", "2026-11-15", 10)];
  const row = meterMonth(sites, sample, "2026-11", meter).get("i")!;
  expect(row.measured).toBeNull();
  expect(row.difference).toBeNull();
  expect(observedMean([null, 0, 10])).toEqual({ value: 5, count: 2 });
  expect(observedMean([null, null, null])).toEqual({ value: null, count: 0 });
});

it("uses the last unique stock count in the selected month, without summing it or pulling next month", () => {
  const initial = point("i", "2026-11-01", 8, "Packungen");
  const latest = point("i", "2026-11-15", 0, "Packungen");
  const next = point("i", "2026-12-01", 12, "Packungen");
  expect(stockMonth([next, latest, initial], "2026-11", "Packungen").get("i")?.value).toBe(0);
  expect(stockMonth([latest, { ...latest, value: 6 }], "2026-11", "Packungen").has("i")).toBe(
    false,
  );
});
