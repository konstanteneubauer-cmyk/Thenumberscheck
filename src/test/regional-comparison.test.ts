import { expect, it } from "vitest";
import { comparisonRegions, regionalMeter, regionalPrices } from "@/lib/regional-comparison";
import type { ComparisonMetric, Sample } from "@/lib/site-comparison";

const sites = [
  { id: "a", name: "Innenstadt", area: "100", counts: { seats: "20" } },
  { id: "b", name: "Nord", area: "250", counts: { seats: "60" } },
  { id: "c", name: "West", area: "200", counts: { seats: "40" } },
];
const plan = [
  { name: "Harz 1", branchIds: ["a", "b"] },
  { name: "Harz 2", branchIds: ["c"] },
];
const regions = comparisonRegions(plan, sites);
const power = { id: "strom", label: "Strom", unit: "kWh", basis: { key: "area", label: "m²" } };
const water = {
  id: "wasser",
  label: "Wasser",
  unit: "Liter",
  basis: { key: "seats", label: "Sitzplatz" },
};
const prices = {
  strom: { standard: "0,39", branches: { b: "0,24" } },
  wasser: { standard: "1,3", branches: {} },
};
const month = "2026-11";
const soap: ComparisonMetric = {
  id: "soap",
  label: "Handseife",
  unit: "Flaschen",
  basis: water.basis,
  tariff: { standard: "4,99", branches: { a: "9,99", c: "6,49" } },
};

function samples(amounts: number[], unit = "kWh"): Sample[] {
  return amounts.flatMap((amount, i) =>
    [100, 100 + amount].map((value, j) => ({
      id: sites[i]!.id + j,
      branch_id: sites[i]!.id,
      value,
      unit,
      recorded_at: month + (j ? "-30" : "-01") + "T06:00:00Z",
    })),
  );
}

it("uses the saved plan once per persisted site and never invents regions", () => {
  expect(comparisonRegions(undefined, sites)).toEqual([]);
  expect(
    comparisonRegions([...plan, { name: "Leer", branchIds: ["b", "unknown"] }], sites)[2]?.sites,
  ).toEqual([]);
  expect(comparisonRegions(plan, sites.slice(0, 2))[1]?.sites).toEqual([]);
});

it("weights by floor area and attributes the extra cost to its source", () => {
  const values = samples([3200, 4500, 3600]);
  const result = regionalMeter(regions, "", power, month, values, prices);
  expect(result.selected).toMatchObject({ name: "Harz 1", rate: 22, amount: 7700, size: 350 });
  expect(result.reference).toBe(18);
  expect(result.difference).toBeCloseTo(0.22222);
  expect(result.potential).toBe(546);
  expect(result.details.map((row) => row.excess)).toEqual([1400, 0]);
  const west = regionalMeter(regions, "Harz 2", power, month, values, prices);
  expect(west.reference).toBe(22);
  expect(west.details.map((row) => row.site.name)).toEqual(["West"]);
  expect(west.potential).toBe(0);
});

it("converts litres back to cubic metres before applying capacity and the tariff", () => {
  const result = regionalMeter(regions, "", water, month, samples([50, 60, 40], "m³"), prices);
  expect(result.selected).toMatchObject({ rate: 1.375, size: 80, amount: 110 });
  expect(result.difference).toBe(0.375);
  expect(result.potential).toBe(39);
});

it("applies each site's tariff and does not present a missing price as zero savings", () => {
  const values = samples([3200, 5500, 3600]);
  expect(regionalMeter(regions, "", power, month, values, prices).potential).toBe(786);
  const partial = { strom: { standard: "", branches: { a: "0,39" } } };
  expect(regionalMeter(regions, "", power, month, values, partial)).toMatchObject({
    missingPrice: true,
    potential: null,
  });
});

it("excludes other time intervals, invalid measurements and missing denominators", () => {
  const values = samples([3200, 4500, 3600]);
  values[3]!.recorded_at = month + "-13T06:00:00Z";
  const result = regionalMeter(regions, "", power, month, values, prices);
  expect(result.selected).toMatchObject({ count: 1, size: 100, rate: 32 });
  expect(result.details[1]?.reason).toBe("Anderer Ablesezeitraum");
  const noSize = comparisonRegions(
    plan,
    sites.map((s) => (s.id === "b" ? { ...s, area: "" } : s)),
  );
  expect(
    regionalMeter(noSize, "", power, month, samples([3200, 4500, 3600]), prices).selected?.size,
  ).toBe(100);
  expect(
    regionalMeter(regions, "", power, month, samples([-5, 4500, 3600]), prices).selected?.count,
  ).toBe(1);
});

it("does not claim savings with no readings, no second region or a zero reference", () => {
  for (const data of [[], samples([3200, 4500]), samples([3200, 4500, 0])]) {
    const result = regionalMeter(regions, "", power, month, data, prices);
    expect(result.difference).toBeNull();
    expect(result.potential).toBeNull();
  }
});

it("compares the same item at current prices and keeps the reference for a one-site region", () => {
  const all = regionalPrices(regions, "", soap, 10);
  expect(all.groups.map((r) => r.saving)).toEqual([50, 15]);
  expect(all).toMatchObject({ current: 214.7, target: 149.7, saving: 65, known: 3 });
  const west = regionalPrices(regions, "Harz 2", soap, 20);
  expect(west).toMatchObject({
    best: { site: { id: "b" } },
    current: 129.8,
    target: 99.8,
    saving: 30,
    known: 1,
  });
  expect(west.groups).toHaveLength(1);
});

it("ignores unpriced sites in both baskets and requires at least two known prices", () => {
  const partial = { ...soap, tariff: { standard: "", branches: { a: "9,99", b: "4,99" } } };
  expect(regionalPrices(regions, "", partial, 10)).toMatchObject({
    missing: 1,
    current: 149.8,
    target: 99.8,
    saving: 50,
  });
  expect(regionalPrices(regions, "Harz 2", partial, 10).saving).toBeNull();
  expect(
    regionalPrices(regions, "", { ...soap, tariff: { standard: "", branches: { a: "4" } } }, 10)
      .saving,
  ).toBeNull();
});

it("rounds the whole joint order only after pricing all comparable units", () => {
  const all = Array.from({ length: 10 }, (_, i) => ({ ...sites[0]!, id: "s" + i }));
  const order = [
    { name: "A", sites: all.slice(0, 5) },
    { name: "B", sites: all.slice(5) },
  ];
  const item = { ...soap, tariff: { standard: "0,06", branches: { s0: "0,055" } } };
  expect(regionalPrices(order, "", item, 1)).toMatchObject({
    current: 0.6,
    target: 0.55,
    saving: 0.05,
    known: 10,
  });
  expect(regionalPrices(order, "B", item, 1)).toMatchObject({
    current: 0.3,
    target: 0.28,
    saving: 0.02,
  });
  expect(
    regionalPrices(
      regions,
      "",
      {
        ...soap,
        tariff: {
          standard: "0,06",
          branches: { a: "0,055" },
        },
      },
      5,
    ),
  ).toMatchObject({ current: 0.88, target: 0.83, saving: 0.05 });
  const equal = { ...soap, tariff: { standard: "0,055", branches: {} } };
  expect(regionalPrices(order, "", equal, 1)).toMatchObject({
    current: 0.55,
    target: 0.55,
    saving: 0,
  });
});

it.each([power, water])(
  "keeps the previous $id closing group when a site leaves or joins a region",
  (utility) => {
    const branches = sites.map((site) => ({ ...site, area: "100", counts: { seats: "20" } }));
    const all = branches.map((site) => ({ name: site.id, sites: [site] }));
    const two = all.slice(0, 2);
    const metric = { ...utility, carryFrom: "2027-01" };
    const tariff = { [metric.id]: { standard: "0,40", branches: {} } };
    const readings = (id: string, values: [string, number][]) =>
      values.map(([day, value]) => ({
        id: id + day,
        branch_id: id,
        recorded_at: "2027-" + day + "T06:00:00Z",
        unit: metric.id === "strom" ? "kWh" : "m³",
        value,
      }));
    const points = [
      ...readings("a", [
        ["01-01", 0],
        ["01-25", 100],
        ["01-31", 200],
        ["02-14", 300],
      ]),
      ...readings("b", [
        ["01-02", 0],
        ["01-25", 50],
        ["02-14", 150],
      ]),
      ...readings("c", [
        ["01-01", 0],
        ["01-31", 100],
        ["02-14", 200],
      ]),
    ];
    const january = regionalMeter(all, "a", metric, "2027-01", points, tariff);
    expect(january.details[0]?.amount).toBe(200);
    const february = regionalMeter(
      two,
      "a",
      { ...metric, regionalOpeningSites: branches },
      "2027-02",
      points,
      tariff,
    );
    expect(february.details[0]?.measured?.from).toBe(january.details[0]?.measured?.to);
    expect(february.details[0]?.measured?.amount).toBe(metric.id === "strom" ? 100 : 100_000);
    expect(february.potential).toBeNull();
    expect(february.groups).toHaveLength(2);

    // In the opposite direction the earlier joint closing must not be skipped.
    const shortJanuary = regionalMeter(two, "a", metric, "2027-01", points, tariff);
    expect(shortJanuary.details[0]?.amount).toBe(100);
    const expanded = regionalMeter(
      all,
      "a",
      { ...metric, regionalOpeningSites: branches.slice(0, 2) },
      "2027-02",
      points,
      tariff,
    );
    expect(expanded.details[0]?.measured?.from).toBe(shortJanuary.details[0]?.measured?.to);
    expect(expanded.details[0]?.amount).toBe(200);
    expect(expanded.potential).toBe(40);
  },
);
