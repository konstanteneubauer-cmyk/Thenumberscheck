import { describe, expect, it } from "vitest";
import {
  capacityBasis,
  materialBasis,
  countedBasis,
  compareSites,
  monthDay,
  type ComparisonMetric,
  type Sample,
} from "@/lib/site-comparison";

const sites = [
  { id: "i", name: "Innenstadt", area: "100", counts: { seats: "50" } },
  { id: "n", name: "Nord", area: "100", counts: { seats: "50" } },
  { id: "w", name: "West", area: "200", counts: { seats: "100" } },
];
const strom: ComparisonMetric = {
  id: "strom",
  label: "Strom",
  unit: "kWh",
  basis: { key: "area", label: "m²" },
};
function point(site: string, timestamp: string, value: number, unit = "kWh"): Sample {
  return { id: site + timestamp + value, branch_id: site, recorded_at: timestamp, value, unit };
}
function month(amounts: number[], unit = "kWh") {
  return sites.flatMap((site, i) => [
    point(site.id, "2026-10-31T23:00:00Z", 2500, unit),
    point(site.id, "2026-11-30T23:00:00Z", 2500 + amounts[i]!, unit),
  ]);
}
const compare = (data: Sample[]) => compareSites(sites, data, "2026-11", strom);

describe("Standortvergleich aus Ablesungen", () => {
  it("uses the weighted reference, German period boundaries and reproduces proposal 1", () => {
    const data = compare(month([1000, 1400, 1600]).reverse());
    expect(data.period).toMatchObject({ from: "2026-11-01", to: "2026-12-01", whole: true });
    expect(data.reference).toBe(10);
    expect(data.priority).toMatchObject({ site: sites[1], intensity: 14, excess: 400 });
    expect(data.priority?.difference).toBeCloseTo(0.4);
    expect(data.rows.at(-1)?.difference).toBeCloseTo(-0.2);
  });
  it("recalculates the reference, other sites and priority after a corrected, deleted or restored endpoint", () => {
    const points = month([1000, 1400, 1600]);
    const corrected = points.map((p) =>
      p.branch_id === "n" && p.value === 3900 ? { ...p, value: 3300 } : p,
    );
    const data = compare(corrected);
    expect(data.reference).toBe(8.5);
    expect(data.priority?.site.name).toBe("Innenstadt");
    expect(data.priority?.difference).toBeCloseTo(10 / 8.5 - 1);
    expect(
      compare(corrected.filter((p) => p.branch_id !== "w" || p.value === 2500)).reference,
    ).toBeNull();
    expect(compare(points).priority?.site.name).toBe("Nord");
  });
  it("includes genuine zero readings, excludes incomplete data and suppresses percentages at a zero reference", () => {
    expect(compare(month([0, 5, 0])).reference).toBe(0.0125);
    expect(compare(month([0, 0, 0])).priority).toBeNull();
    expect(compare(month([0, 0, 0])).rows.every((row) => row.difference === null)).toBe(true);
    const result = compareSites(
      sites.map((s) => (s.id === "i" ? { ...s, area: "0" } : s)),
      month([100, 105, 90]),
      "2026-11",
      strom,
    );
    expect(result.reference).toBeNull();
    expect(result.rows.find((row) => row.site.id === "i")?.reason).toMatch(/Fläche/);
  });
  it("does not turn a reset, mixed units or conflicting readings into a healthy consumption", () => {
    for (const bad of [
      point("n", "2026-11-10T10:00:00Z", 100),
      point("n", "2026-11-10T10:00:00Z", 3000, "m³"),
      point("n", "2026-11-30T23:00:00Z", 3800),
    ]) {
      const result = compare([...month([1000, 1400, 1600]), bad]);
      expect(result.reference).toBeNull();
      expect(result.rows.find((r) => r.site.id === "n")?.intensity).toBeNull();
    }
  });
  it("keeps measured partial periods separate from other periods and excludes other companies' site IDs", () => {
    const points = sites.flatMap((s, i) => [
      point(s.id, "2026-11-05T07:00:00Z", 100),
      point(s.id, i === 2 ? "2026-11-25T07:00:00Z" : "2026-11-20T07:00:00Z", 200),
    ]);
    const result = compare([...points, point("outside", "2026-11-20T07:00:00Z", 1e6)]);
    expect(result.peers).toHaveLength(2);
    expect(result.reference).toBeNull();
    expect(result.period?.whole).toBe(false);
    expect(result.rows.find((row) => row.site.id === "w")?.reason).toBe("Anderer Ablesezeitraum");
  });
  it("water uses litre differences and the actual industry capacity", () => {
    const metric = {
      id: "wasser",
      label: "Wasser",
      unit: "Liter",
      basis: capacityBasis("Restaurant / Gastronomie", ""),
    };
    const data = compareSites(sites, month([25, 20, 55], "m³"), "2026-11", metric);
    expect(data.reference).toBe(500);
    expect(data.rows.find((row) => row.site.id === "w")?.intensity).toBe(550);
    expect(data.priority).toBeNull();
    expect(capacityBasis("Kindergarten / Kita", "").key).toBe("children");
    expect(capacityBasis("Fitnessstudio", "").key).toBe("members");
  });
  it("handles year rollover, intermediate readings and month-end reporting", () => {
    expect(monthDay("2027-01", 0, 0)).toBe("2026-12-31");
    const readings = sites.flatMap((s) => [
      point(s.id, "2026-10-31T14:00:00Z", 100),
      point(s.id, "2026-11-09T14:00:00Z", 140),
      point(s.id, "2026-11-30T14:00:00Z", 200),
    ]);
    expect(compare(readings).period).toMatchObject({
      amount: 100,
      whole: false,
      from: "2026-10-31",
      to: "2026-11-30",
    });
  });
});

it.each([
  ["Kindergarten / Kita", "Kind", "Kinder"],
  ["Fitnessstudio", "Mitglied", "Mitglieder"],
  ["Restaurant / Gastronomie", "Sitzplatz", "Sitzplätze"],
  ["Bäckerei / Café", "Sitzplatz", "Sitzplätze"],
  ["Reinigung / Gebäudereinigung", "m²", "m²"],
  ["Physiotherapie / Reha", "Behandlungsplatz", "Behandlungsplätze"],
  ["Hotel / Pension", "Zimmer", "Zimmer"],
  ["Pflege / Altenheim", "Bewohner", "Bewohner"],
  ["Sonstiges", "Kindergartenplatz", "Kindergartenplätze"],
])("uses the right capacity forms for %s", (industry, singular, plural) => {
  const { label } = capacityBasis(industry, "Kindergartenplatz");
  expect(label).toBe(singular);
  expect(countedBasis(label, 1)).toBe(singular);
  expect(countedBasis(label, 20)).toBe(plural);
  expect(countedBasis(label, 120)).toBe(plural);
});

it("compares cleaning sites by floor area even with a previously saved object count", () => {
  const basis = capacityBasis("Reinigung / Gebäudereinigung", "");
  expect(basis).toEqual({ key: "area", label: "m²" });
  expect(materialBasis("Handseife", basis)).toEqual(basis);
  const cleaningSites = sites.map((site, i) => ({
    ...site, counts: i === 0 ? { cleaningObjects: "4" } : site.counts,
  }));
  const result = compareSites(cleaningSites, month([10, 10, 20], "m³"), "2026-11", {
    id: "wasser", label: "Wasser", unit: "Liter", basis,
  });
  expect(result.rows.map(row => row.intensity)).toEqual([100, 100, 100]);
});

it("compares floor cleaners by site area and hygiene supplies by industry capacity", () => {
  const seats = { key: "seats", label: "Sitzplatz" };
  expect(materialBasis("Boden-Reiniger", seats)).toEqual({ key: "area", label: "m²" });
  expect(materialBasis("Toilettenpapier", seats)).toEqual(seats);
  expect(materialBasis("Handseife", seats)).toEqual(seats);
});
