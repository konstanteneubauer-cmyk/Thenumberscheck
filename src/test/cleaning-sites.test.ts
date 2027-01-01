import { expect, it } from "vitest";
import { cleaningSite, recordsAtSite } from "@/lib/cleaning-sites";
import { weeklyReadings } from "@/lib/weekly-readings";
import { compareSites, type ComparisonMetric } from "@/lib/site-comparison";

const sites = [
  { id: "praxis", name: "Praxis", cleaningSite: cleaningSite() },
  { id: "lager", name: "Lager", cleaningSite: cleaningSite({ kind: "warehouse" }) },
  {
    id: "strom",
    name: "Gerätelager",
    cleaningSite: cleaningSite({ kind: "warehouse", strom: true }),
  },
  {
    id: "wasser",
    name: "Waschraum",
    cleaningSite: cleaningSite({ kind: "warehouse", wasser: true }),
  },
  {
    id: "beide",
    name: "Zentrale",
    cleaningSite: cleaningSite({ kind: "warehouse", strom: true, wasser: true }),
  },
].map((site) => ({ ...site, area: "100", counts: {} }));

it("requires only opted-in warehouse meters in the weekly checklist", () => {
  const weekly = weeklyReadings(
    sites,
    { weekday: 1, strom: true, wasser: true, materials: [] },
    { points: [], stocks: new Map() },
    "2027-01-05",
  );
  expect(weekly.rows.map((r) => [r.id, r.missing])).toEqual([
    ["lager", []],
    ["strom", ["Strom"]],
    ["wasser", ["Wasser"]],
    ["beide", ["Strom", "Wasser"]],
  ]);
  expect(weekly.rows[0]?.status).toBe("Keine Vorgaben");
});
it("uses separate comparison groups for electricity and water", () => {
  for (const id of ["strom", "wasser"] as const) {
    const metric: ComparisonMetric = {
      id,
      label: id,
      unit: id === "strom" ? "kWh" : "Liter",
      basis: { key: "area", label: "m²" },
    };
    expect(
      compareSites(sites, [], "2027-01", metric)
        .rows.map((r) => r.site.id)
        .sort(),
    ).toEqual(["beide", id]);
  }
});
it("ignores invalid meter flags and preserves ordinary locations", () => {
  expect(cleaningSite({ kind: "customer", wasser: true })).toEqual(cleaningSite());
  expect(cleaningSite({ kind: "warehouse", strom: "true" }).strom).toBe(false);
  expect(recordsAtSite({}, "strom")).toBe(true);
});
