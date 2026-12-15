import { expect, it } from "vitest";
import {
  historyMonths,
  meterMonth,
  observedMean,
  readingDetails,
  stockMonth,
  stockMonthLevels,
  stockUnitForMonth,
} from "../lib/site-history";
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

it("uses the same boundary reading once as a closing and opening balance", () => {
  const values = [
    [4, 12, 20, 36, 55, 125],
    [4, 7, 10, 30, 55, 110],
    [15, 22, 30, 56, 85, 150],
  ];
  const days = ["2026-09-01", "2026-09-15", "2026-10-01", "2026-10-15", "2026-11-01", "2026-12-01"];
  const samples = sites.flatMap((site, i) => days.map((d, k) => point(site.id, d, values[i]![k]!)));
  const result = historyMonths("2026-11").map((month) =>
    meterMonth(sites, samples, month, meter).get("i")!,
  );
  expect(result.map((r) => r.measured?.amount)).toEqual([16, 35, 70]);
  expect(observedMean(result.map((r) => r.measured?.amount ?? null))).toEqual({
    value: 121 / 3,
    count: 3,
  });
  expect(result[0]?.difference).toBeCloseTo(16 / 100 / (37 / 550) - 1);
});

it("carries the twenty-sixth forward without extrapolating or dropping the gap", () => {
  const sample = [
    point("i", "2026-10-05", 100),
    point("i", "2026-10-17", 112),
    point("i", "2026-10-26", 130),
    point("i", "2026-11-10", 160),
    point("n", "2026-10-05", 12),
    point("n", "2026-10-26", 12),
  ];
  expect(meterMonth(sites, sample, "2026-10", meter).get("i")?.measured).toMatchObject({
    amount: 30,
    from: "2026-10-05",
    to: "2026-10-26",
    whole: false,
  });
  const result = meterMonth(sites, sample, "2026-10", meter);
  expect(result.get("n")?.measured?.amount).toBe(0);
  expect(result.get("i")?.difference).toBeNull();
  expect(meterMonth(sites, sample, "2026-11", meter).get("i")?.measured).toMatchObject({
    amount: 30,
    from: "2026-10-26",
    to: "2026-11-10",
    whole: false,
  });
  expect(observedMean([null, 0, 10])).toEqual({ value: 5, count: 2 });
  expect(observedMean([null, null, null])).toEqual({ value: null, count: 0 });
});

it("does not compare different start or end dates, even when all sites have measurements", () => {
  const points = sites.flatMap(({ id }, index) => [
    point(id, "2026-10-05", 10),
    point(id, index === 2 ? "2026-10-25" : "2026-10-26", 40),
  ]);
  const result = meterMonth(sites, points, "2026-10", meter);
  expect([...result.values()].map(({ measured }) => measured?.amount)).toEqual([30, 30, 30]);
  expect([...result.values()].every(({ difference }) => difference === null)).toBe(true);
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

it("shows the preceding reading's difference across month boundaries and a same-period weighted reference", () => {
  const values = [
    [4, 12, 20],
    [4, 7, 10],
    [15, 22, 30],
  ];
  const days = ["2026-09-01", "2026-09-15", "2026-10-01"];
  const samples = sites.flatMap(({ id }, i) => days.map((d, k) => point(id, d, values[i]![k]!)));
  const rows = readingDetails(sites, [samples[2]!, ...samples.reverse()], meter, false).get("i")!;
  expect(rows.map(({ day, amount }) => [day, amount])).toEqual([
    ["2026-09-01", null],
    ["2026-09-15", 8],
    ["2026-10-01", 8],
  ]);
  expect(rows[1]?.reference).toBeCloseTo(18 / 550);
  expect(rows[1]?.referenceTotals).toEqual({ amount: 18, size: 550 });
  expect(rows[2]?.reference).toBeCloseTo(19 / 550);
  const sparse = samples.filter(
    (s) => !(s.branch_id === "w" && s.recorded_at.startsWith(days[1]!)),
  );
  const incomplete = readingDetails(sites, sparse, meter, false).get("i")!;
  expect(incomplete[2]?.amount).toBe(8);
  expect(incomplete[2]?.reference).toBeNull();
});

it("keeps measured zero, skips negative differences, and never derives consumption from inventory counts", () => {
  const days = ["2026-09-01", "2026-09-05", "2026-09-06", "2026-09-07"];
  const samples = sites.flatMap(({ id }) => days.map((d, k) => point(id, d, [10, 10, 5, 6][k]!)));
  const entries = readingDetails(sites, samples, meter, false).get("i")!;
  expect(entries.map((r) => r.amount)).toEqual([null, 0, null, 1]);
  expect(entries.map((r) => r.reference)).toEqual([null, 0, null, 3 / 550]);
  const stockMetric = { ...meter, id: "papier", unit: "Packungen" };
  const stock = samples.map((s) => ({ ...s, unit: "Packungen" }));
  expect(
    readingDetails(sites, stock, stockMetric, true)
      .get("i")
      ?.map((r) => r.amount),
  ).toEqual([null, null, null, null]);
});

it("uses the configured capacity for water and keeps raw differences in cubic metres", () => {
  const metric = { ...meter, id: "wasser", unit: "l", basis: { key: "seats", label: "Sitzplatz" } };
  const samples = sites.flatMap(({ id }, i) => [
    point(id, "2026-09-01", 10, "m³"),
    point(id, "2026-10-01", 11 + i, "m³"),
  ]);
  expect(readingDetails(sites, samples, metric, false).get("i")?.[1]).toMatchObject({
    amount: 1,
    reference: 6 / 120,
  });
});

it("marks 70 kWh in 30 days using the site's earlier pace, but not 40 kWh for four weeks", () => {
  const prior = [
    point("i", "2026-09-01", 4),
    point("i", "2026-09-15", 12),
    point("i", "2026-10-01", 20),
    point("i", "2026-10-15", 36),
    point("i", "2026-11-01", 55),
  ];
  const rows = readingDetails(
    sites,
    [...prior, point("i", "2026-12-01", 125), point("i", "2026-12-15", 160)],
    meter,
    false,
  ).get("i")!;
  expect(rows.map((row) => row.highUsageDays)).toEqual([null, null, null, null, null, 30, 14]);
  expect(rows[5]?.amount).toBe(70);
  const longer = readingDetails(sites, [...prior, point("i", "2026-11-29", 95)], meter, false)
    .get("i")!
    .at(-1);
  expect(longer).toMatchObject({ amount: 40, highUsageDays: null });
});

it("does not mark short history or blend the rates of different branches", () => {
  const data = [
    point("i", "2026-09-01", 0),
    point("i", "2026-09-15", 8),
    point("i", "2026-10-01", 16),
    point("i", "2026-10-15", 24),
    point("n", "2026-11-01", 50),
    point("n", "2026-12-01", 200),
  ];
  expect(readingDetails(sites, data, meter, false).get("n")!.at(-1)).toMatchObject({
    amount: 150,
    highUsageDays: null,
  });
});

it.each([
  [134, false],
  [135, false],
  [136, true],
])("marks the interval only above 35 percent (daily use %i)", (amount, flagged) => {
  const samples = [0, 100, 200, 300, 300 + amount].map((value, i) =>
    point("i", "2026-10-0" + (i + 1), value),
  );
  const row = readingDetails(sites, samples, meter, false).get("i")!.at(-1)!;
  expect(row.highUsageDays).toBe(flagged ? 1 : null);
  if (flagged) expect(row.highUsageDifference).toBeCloseTo(0.36);
});

const soap: ComparisonMetric = { ...meter, id: "seife", label: "Handseife", unit: "Flaschen" };
const soapPoint = (site: string, day: string, value: number) => point(site, day, value, "Flaschen");

it.each([7, 7.1, 7.9])(
  "warns for the same two-litre decline from a starting level of %s",
  (start) => {
    const days = ["2026-11-16", "2026-11-23", "2026-11-30", "2026-12-07", "2026-12-14"];
    const samples = [0, 1, 2, 3, 5].map((drop, i) =>
      point("i", days[i]!, Number((start - drop).toFixed(1)), "Liter"),
    );
    const row = readingDetails(sites, samples, { ...soap, unit: "Liter" }, true)
      .get("i")!
      .at(-1);
    expect(row).toMatchObject({
      stockChange: -2,
      stockWarning: { kind: "rapid-drop", quantity: 2, days: 7, referenceDaily: 1 / 7 },
    });
  },
);

it("shows a recent unusually fast stock drop, no warning for restock, and flags measured zero only", () => {
  const samples = [
    soapPoint("n", "2026-09-01", 8),
    soapPoint("n", "2026-09-12", 7),
    soapPoint("n", "2026-09-26", 6),
    soapPoint("n", "2026-10-12", 5),
    soapPoint("n", "2026-10-19", 2),
    soapPoint("n", "2026-10-26", 7),
    soapPoint("n", "2026-11-02", 6),
    soapPoint("w", "2026-11-02", 0),
    point("i", "2026-11-02", 0, "Liter"),
  ];
  const details = readingDetails(sites, samples, soap, true);
  expect(details.get("n")!.map((row) => row.stockWarning)).toEqual([
    undefined,
    undefined,
    undefined,
    undefined,
    { kind: "rapid-drop", days: 7, quantity: 3, referenceDaily: 1 / 11 },
    undefined,
    undefined,
  ]);
  expect(details.get("n")!.every((row) => row.amount === null && row.highUsageDays === null)).toBe(
    true,
  );
  expect(details.get("w")![0]?.stockWarning).toEqual({ kind: "empty" });
  expect(details.get("i")![0]?.stockWarning).toBeUndefined();
  expect(stockMonth(samples, "2026-11", soap.unit).get("w")?.value).toBe(0);
  expect(stockMonth(samples, "2026-11", soap.unit).has("i")).toBe(false);
});

it("requires a real local baseline and guards short reading gaps and single packs", () => {
  const samples = [
    soapPoint("n", "2026-09-01", 20),
    soapPoint("n", "2026-09-15", 19),
    soapPoint("n", "2026-09-29", 18),
    soapPoint("n", "2026-10-13", 17),
    soapPoint("n", "2026-10-17", 16),
    soapPoint("n", "2026-10-18", 13),
    soapPoint("w", "2026-10-12", 6),
    soapPoint("w", "2026-10-19", 1),
  ];
  const details = readingDetails(sites, samples, soap, true);
  expect([...details.values()].flat().every((row) => !row.stockWarning)).toBe(true);
  const counts = [soapPoint("i", "2026-10-12", 0), soapPoint("i", "2026-10-12", 2)];
  const warnings = readingDetails(sites, counts, soap, true).get("i")!;
  expect(warnings.map((row) => row.stockWarning?.kind)).toEqual(["conflict", "conflict"]);
});

it("compares visible declines per seat and excludes restocks and mismatched periods", () => {
  const metric = { ...soap, basis: { key: "seats", label: "Sitzplatz" } };
  const samples = sites.flatMap(({ id }) => [
    soapPoint(id, "2026-10-01", 8),
    soapPoint(id, "2026-10-08", 6),
    soapPoint(id, "2026-10-15", 10),
    soapPoint(id, "2026-10-22", 8),
  ]);
  expect(meterMonth(sites, samples, "2026-10", metric).get("i")?.measured).toBeNull();
  const steady = sites.flatMap(({ id }) => [
    soapPoint(id, "2026-10-01", 8),
    soapPoint(id, "2026-10-08", 6),
    soapPoint(id, "2026-10-22", 4),
  ]);
  const rows = meterMonth(sites, steady, "2026-10", metric);
  expect(rows.get("i")?.measured?.amount).toBe(4);
  expect(rows.get("i")?.difference).toBeCloseTo(1);
  expect(rows.get("w")?.difference).toBeCloseTo(0);
  expect(rows.get("n")?.difference).toBeCloseTo(-1 / 3);
  const details = readingDetails(sites, samples, metric, true);
  expect(details.get("i")?.map((row) => row.stockChange)).toEqual([undefined, -2, 4, -2]);
  expect(meterMonth(sites, steady.slice(1), "2026-10", metric).get("i")?.difference).toBeNull();
});

it("keeps historical units and starts a fresh interval after changing the counting unit", () => {
  const metric = {
    ...soap,
    unit: "Kartons",
    pastPrices: { Flaschen: { standard: "2", branches: {} } },
  };
  const samples = [
    soapPoint("i", "2026-09-01", 10),
    soapPoint("i", "2026-09-08", 8),
    point("i", "2026-10-01", 2, "Kartons"),
    point("i", "2026-10-08", 1, "Kartons"),
  ];
  expect(stockUnitForMonth(samples, "2026-09", metric)).toBe("Flaschen");
  expect(stockUnitForMonth(samples, "2026-10", metric)).toBe("Kartons");
  const rows = readingDetails(sites, samples, metric, true).get("i")!;
  expect(rows.map((row) => row.stockChange)).toEqual([undefined, -2, undefined, -1]);
});

it("distinguishes a conflicting latest count from zero, missing data and a later valid count", () => {
  const zero = soapPoint("i", "2026-11-15", 0);
  const old = soapPoint("i", "2026-11-10", 2);
  const next = soapPoint("i", "2026-11-16", 4);
  for (const other of [
    { ...zero, value: 2 },
    { ...zero, unit: "Kisten" },
  ]) {
    const samples = [other, old, zero];
    const latest = stockMonthLevels(samples, "2026-11", soap.unit);
    expect(latest.stocks.size).toBe(0);
    expect([...latest.conflicts]).toEqual(["i"]);
    const resolved = stockMonthLevels([next, ...samples], "2026-11", soap.unit);
    expect(resolved.conflicts.size).toBe(0);
    expect(resolved.stocks.get("i")?.value).toBe(4);
  }
  expect(stockMonth([old, zero, { ...zero }], "2026-11", soap.unit).get("i")?.value).toBe(0);
});

it("reports balances per site and never mixes stock units in monthly comparisons", () => {
  const metric = {
    ...soap,
    unit: "Liter",
    pastPrices: { Flaschen: { standard: "3,55", branches: {} } },
  };
  const samples = [
    soapPoint("i", "2026-11-02", 20),
    soapPoint("i", "2026-11-16", 10),
    soapPoint("w", "2026-11-02", 15),
    soapPoint("w", "2026-11-16", 10),
    point("n", "2026-11-02", 1.75, "Liter"),
    point("n", "2026-11-16", 1.5, "Liter"),
  ];
  const balances = stockMonthLevels(samples, "2026-11");
  expect(balances.stocks.get("i")).toMatchObject({ unit: "Flaschen", value: 10 });
  expect(balances.stocks.get("n")).toMatchObject({ unit: "Liter", value: 1.5 });
  const monthly = meterMonth(sites, samples, "2026-11", metric);
  expect(monthly.get("i")?.costPeers?.map((row) => row.id)).toEqual(["i", "w"]);
  expect(monthly.get("i")?.difference).toBeNull();
  expect(monthly.get("n")?.costPeers).toBeNull();

  const changed = [...samples, point("i", "2026-11-21", 2, "Liter")];
  expect(stockMonthLevels(changed, "2026-11").stocks.get("i")?.value).toBe(2);
  expect(meterMonth(sites, changed, "2026-11", metric).get("i")?.measured).toBeNull();
});
