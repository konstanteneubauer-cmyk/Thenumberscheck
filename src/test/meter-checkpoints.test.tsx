import { renderOpenSavingsPanel } from "./render-open-savings-panel";
import { cleanup } from "@testing-library/react";
import { afterEach, expect, it } from "vitest";
import { priorMeterReadings } from "@/lib/meter-baseline";
import { MonthlyExcess } from "@/components/monthly-excess";
import { SavingsMeter } from "@/components/savings-meter";
import { regionalMeter } from "@/lib/regional-comparison";
import { meterMonth, readingDetails } from "@/lib/site-history";
import { overview, savingsReports, type SavingsReading } from "@/lib/savings-overview";
import { decimalProduct, decimalSum } from "@/lib/decimal-quantity";

const sites = ["A", "B", "C"].map((id) => ({
  id,
  name: id,
  area: "100",
  counts: { seats: "20" },
}));
const regions = [
  { name: "Ost", sites: sites.slice(0, 1) },
  { name: "West", sites: sites.slice(1) },
];
const power = { id: "strom", unit: "kWh", basis: { key: "area", label: "m²" }, label: "Strom" };
const water = {
  id: "wasser",
  unit: "Liter",
  basis: { key: "seats", label: "Sitzplatz" },
  label: "Wasser",
};
const prices = {
  strom: { standard: "0,39", branches: {} },
  wasser: { standard: "1,30", branches: {} },
};
const month = "2026-11";
const report = (rows: SavingsReading[]) =>
  savingsReports({ sites, metrics: [power, water], prices }, rows, [month], "2026-12-15")[0]!;
const row = (
  site: string,
  day: string,
  value: number,
  metric = power,
  hour = "06:00",
): SavingsReading => ({
  id: site + day + hour,
  branch_id: site,
  reading_type: metric.id,
  material_id: null,
  value,
  unit: metric === power ? "kWh" : "m³",
  recorded_at: month + "-" + day + "T" + hour + ":00+01:00",
});
afterEach(cleanup);

it("uses the latest actual checkpoint shared by the cohort and advances when peers catch up", () => {
  const points = sites.flatMap(({ id }, i) => [
    row(id, "02", 0),
    row(id, "09", i ? 500 : 1000),
    row(id, "16", i ? 1000 : 2000),
  ]);
  points.push(row("A", "23", 3000));
  const snapshot = report(points);
  expect(snapshot.total).toBe(390);
  expect(snapshot.strom.period).toMatchObject({ to: "2026-11-16", newerThrough: "2026-11-23" });
  expect(meterMonth(sites, points, month, power).get("A")?.measured).toEqual(
    snapshot.strom.rows.find((r) => r.site.id === "A")?.measured,
  );
  expect(regionalMeter(regions, "Ost", power, month, points, prices).potential).toBe(390);
  const { container } = renderOpenSavingsPanel(
    <SavingsMeter report={snapshot.strom} siteId="B" month={month} details={[]} />,
  );
  expect(container).toHaveTextContent("Vergleich vom 02.11.2026 bis 16.11.2026");
  expect(container).toHaveTextContent("Neuere Einzelablesungen bis 23.11.2026");
  points.push(row("B", "23", 1500), row("C", "23", 1500));
  expect(report(points).total).toBe(585);
  expect(report(points).strom.period?.newerThrough).toBeUndefined();
  // Never recover an earlier valid period to mask a reset.
  points.push(row("A", "24", 10));
  expect(report(points).strom.rows[0]?.reason).toContain("Rückgang");
});

it("keeps the common morning checkpoint after an evening reading and counts each site once", () => {
  const points = sites.flatMap(({ id }, i) => [row(id, "02", 0), row(id, "16", i ? 1000 : 2000)]);
  points.push(row("A", "16", 2400, power, "18:00"));
  expect(report(points).total).toBe(390);
  points.push(row("A", "16", 2100, power, "06:20"));
  expect(report(points).total).toBe(429);
  points.push(row("B", "16", 1200, power, "18:00"), row("C", "16", 1200, power, "18:00"));
  expect(report(points).total).toBe(468);
});

it("rejects equally long shifts overlapping for only ten minutes", () => {
  const points = ["A", "B"].flatMap((id, i) => [
    row(id, "06", 0, power, i ? "23:55" : "00:05"),
    row(id, "07", i ? 100 : 150, power, i ? "23:55" : "00:05"),
  ]);
  expect(report(points).strom.total).toBeNull();
  expect(regionalMeter(regions, "Ost", power, month, points, prices).potential).toBeNull();
  expect(meterMonth(sites, points, month, power).get("A")?.costPeers).toBeNull();
  points.push(row("C", "06", 0, power, "23:55"), row("C", "07", 100, power, "23:55"));
  expect(readingDetails(sites, points, power, false).get("B")?.at(-1)?.reference).toBeNull();
  expect(report(points).strom.rows[0]?.saving).toBeNull();
});

it.each([
  { a: 637.26, b: 147.11, cost: 0.2, excess: 0.15 },
  { a: 644.12, b: 154.12, cost: 0, excess: 0 },
])(
  "uses decimal quantities for water comparisons and half-cent amounts ($a)",
  ({ a, b, cost, excess }) => {
    const points = [
      row("A", "02", 612.11, water),
      row("A", "16", a, water),
      row("B", "02", 122.11, water),
      row("B", "16", b, water),
    ];
    const snapshot = report(points);
    expect(snapshot.wasser.rows[0]).toMatchObject({ excess, saving: cost });
    expect(overview([snapshot]).annual).toBe(cost ? 2.4 : 0);
    expect(regionalMeter(regions, "Ost", water, month, points, prices).potential).toBe(cost);
    const own = meterMonth(sites, points, month, water).get("A")!;
    const { container } = renderOpenSavingsPanel(
      <>
        <MonthlyExcess
          site={sites[0]!}
          scale={1000}
          unit="m³"
          price="1,30"
          monthLabel="November"
          consumptionLabel="Wasser"
          actual={own.measured!.amount / 1000}
          size={20}
          basis="Sitzplatz"
          peers={own.costPeers!}
        />
        <SavingsMeter report={snapshot.wasser} siteId="A" month={month} details={[]} />
      </>,
    );
    expect(container.querySelector(".monthly-excess")).toHaveTextContent(
      cost ? "0,20 €" : "0,00 €",
    );
    if (!cost) expect(container).not.toHaveTextContent(/höherer Verbrauch|Zuerst prüfen|0 % mehr/);
  },
);

it("retains small decimal quantities and differences between large balances", () => {
  expect(decimalSum([999999999.009, -999999999])).toBe(0.009);
  expect(decimalSum([0.3, -0.2, -0.1])).toBe(0);
  expect(decimalProduct(decimalSum([3e-7, 7e-7]), 1000)).toBe(0.001);
});

it("retains a three-site comparison even if only two have submitted the month end", () => {
  const points = sites.flatMap(({ id }, i) => [row(id, "01", 500), row(id, "16", i ? 1500 : 2500)]);
  points.push(row("B", "30", 2400), row("C", "30", 2400));
  expect(report(points).total).toBe(390);
  expect(report(points).strom.period).toMatchObject({ to: "2026-11-16", whole: false });
  points.push(row("A", "30", 4400));
  expect(report(points).total).toBe(780);
  expect(report(points).strom.period).toMatchObject({ to: "2026-11-30", whole: true });
});

it("uses the first common current reading when only A has a prior opening balance", () => {
  const points = sites.flatMap(({ id }, i) => [row(id, "02", 500), row(id, "16", i ? 1500 : 2500)]);
  points.push({ ...row("A", "28", 450), recorded_at: "2026-10-28T06:00:00+01:00" });
  expect(report(points).total).toBe(390);
  const snapshot = report(points).strom;
  expect(snapshot.period).toMatchObject({ from: "2026-11-02", earlierFrom: "2026-10-28" });
  const { container } = renderOpenSavingsPanel(
    <SavingsMeter report={snapshot} siteId="B" month={month} details={[]} />,
  );
  expect(container).toHaveTextContent("Vergleich vom 02.11.2026 bis 16.11.2026");
  expect(container).toHaveTextContent("Frühere Einzelablesungen");
});

it.each([
  ["01", "06:00"],
  ["02", "06:00"],
])("keeps the common start after an earlier reading on November %s at %s", (day, time) => {
  const points = sites.flatMap(({ id }, i) => [
    row(id, "02", 500, power, "08:00"),
    row(id, "16", i ? 1500 : 2500),
  ]);
  points.push(row("A", day, 300, power, time));
  const snapshot = report(points);
  expect(snapshot.total).toBe(390);
  expect(snapshot.strom.period).toMatchObject({
    from: "2026-11-02",
    earlierFrom: "2026-11-" + day,
    first: { recorded_at: "2026-11-02T08:00:00+01:00" },
  });
  expect(meterMonth(sites, points, month, power).get("A")?.measured?.amount).toBe(2000);
  expect(regionalMeter(regions, "Ost", power, month, points, prices).potential).toBe(390);
});

it.each([32.011, 32.02])(
  "does not describe a small real difference as zero percent for %d",
  (value) => {
    const snapshot = report([
      row("A", "02", 0, water),
      row("A", "16", value, water),
      row("B", "02", 0, water),
      row("B", "16", 32.01, water),
    ]);
    const { container } = renderOpenSavingsPanel(
      <SavingsMeter report={snapshot.wasser} siteId="A" month={month} details={[]} />,
    );
    expect(container).toHaveTextContent("< 0,1 % mehr");
    expect(container).not.toHaveTextContent("Zuerst prüfen");
  },
);

it.each([power, water])(
  "uses the shared $id opening across months once, including a partial first-day report",
  (metric) => {
    const next = "2026-12";
    const december = (id: string, day: string, value: number): SavingsReading => ({
      ...row(id, day, value, metric),
      id: next + id + day,
      recorded_at: next + "-" + day + "T06:00:00+01:00",
    });
    const data = sites.flatMap(({ id }, i) => [
      row(id, "01", 100, metric),
      row(id, "30", 1000, metric),
      december(id, "14", i ? 2000 : 3000),
    ]);
    const reports = () =>
      savingsReports({ sites, metrics: [power, water], prices }, data, [month, next], "2026-12-15");
    const amount = metric === power ? 390 : 1300;
    for (const point of [
      december("A", "01", 1140),
      december("A", "07", 2000),
      december("B", "07", 1500),
      december("C", "07", 1500),
      december("B", "01", 1070),
    ]) {
      data.push(point);
      const periods = reports();
      expect(periods.map((r) => r.total)).toEqual([0, amount]);
      const own = meterMonth(sites, data, next, metric).get("A")!;
      expect(own.measured).toMatchObject({ from: "2026-11-30", to: "2026-12-14" });
      expect(own.measured?.first).toEqual(
        meterMonth(sites, data, month, metric).get("A")?.measured?.last,
      );
      expect(regionalMeter(regions, "Ost", metric, next, data, prices).potential).toBe(amount);
    }
    // Once everyone reads on the first, the closing and opening move together.
    data.push(december("C", "01", 1070));
    const key = metric === power ? "strom" : "wasser";
    expect(reports().map((r) => r[key].rows[0]!.amount)).toEqual([1040, 1860]);
    expect(overview(reports()).total).toBe(amount);
    // A conflicting reading cannot be hidden behind the shared boundary.
    data.pop();
    data.push(december("A", "01", 800));
    for (const report of reports()) {
      expect(report[key].rows[0]!.measured).toBeNull();
    }
  },
);

it("uses the full comparison when the third location covers only the first week", () => {
  const rows = sites.flatMap(({ id }) => [row(id, "01", 1000), row(id, "08", 1250)]);
  rows.push(row("A", "30", 3000), row("B", "30", 2000));
  const result = report(rows);
  expect(result.strom.period).toMatchObject({ from: "2026-11-01", to: "2026-11-30", whole: true });
  expect(overview([result])).toMatchObject({ total: 390, annual: 4680 });
  expect(result.strom.rows[2]).toMatchObject({
    reason: "Anderer Ablesezeitraum",
    amount: 250,
    saving: null,
  });
  const { container } = renderOpenSavingsPanel(
    <SavingsMeter report={result.strom} siteId="C" month={month} details={[]} />,
  );
  expect(container.querySelector(".sp-meter-comparison tbody tr:last-child")).toHaveTextContent(
    "01.11.2026 bis 08.11.2026",
  );
  expect(container).toHaveTextContent("Vergleich vom 01.11.2026 bis 30.11.2026");
  const a = meterMonth(sites, rows, month, power).get("A");
  expect(a?.costPeers?.map((site) => site.id).sort()).toEqual(["A", "B"]);
  expect(a?.difference).toBeNull();
  expect(regionalMeter(regions, "Ost", power, month, rows, prices).potential).toBe(390);
});

it("uses a common end for stock, retaining current inventory and excluding replenishments", () => {
  const soap = {
    ...power,
    id: "soap",
    label: "Seife",
    unit: "Flaschen",
    tariff: { standard: "10", branches: {} },
  };
  const stock = (id: string, day: string, value: number): SavingsReading => ({
    ...row(id, day, value),
    reading_type: "betriebsmittel",
    material_id: soap.id,
    unit: soap.unit,
  });
  const values = sites.flatMap(({ id }, i) => [
    { ...stock(id, "31", 20), recorded_at: "2026-10-31T06:00:00+01:00" },
    stock(id, "08", i ? 15 : 10),
  ]);
  const result = () =>
    savingsReports({ sites, metrics: [power, water, soap] }, values, [month], "2026-12-15")[0]!
      .materials[0]!;
  values.push(stock("A", "15", 8));
  expect(result().rows[0]).toMatchObject({
    measured: { from: "2026-10-31", to: "2026-11-08", newerThrough: "2026-11-15" },
    stock: { value: 8 },
    reachAmount: 12,
    reach: 10,
    amount: 10,
    saving: 50,
  });
  expect(meterMonth(sites, values, month, soap).get("A")?.measured).toEqual(
    result().rows[0]!.measured,
  );
  values.push(stock("B", "15", 14), stock("C", "15", 14));
  expect(result().rows[0]).toMatchObject({ amount: 12, saving: 60 });
  values.push(stock("A", "16", 20));
  expect(result().rows[0]).toMatchObject({ measured: null, saving: null, stock: { value: 20 } });
});

it("prevents unrelated and unscaled locations from changing the shared opening", () => {
  const valid = sites.map((site) => (site.id === "C" ? { ...site, area: "" } : site));
  const points = [
    { ...row("A", "31", 100), recorded_at: "2026-10-31T06:00:00+01:00" },
    { ...row("B", "31", 100), recorded_at: "2026-10-31T06:00:00+01:00" },
    row("A", "01", 120),
    row("C", "01", 130),
    row("Other", "01", 70),
    row("A", "15", 2100),
    row("B", "15", 1100),
    row("C", "15", 1100),
  ];
  const own = meterMonth(valid, points, month, power).get("A");
  expect(own?.measured).toMatchObject({ from: "2026-10-31", amount: 2000 });
  expect(own?.costPeers?.map((site) => site.id).sort()).toEqual(["A", "B"]);
});

it("retains a month even when several other sites contribute only one shared week", () => {
  const all = [...sites, { ...sites[0]!, id: "D" }, { ...sites[0]!, id: "E" }];
  const rows = all.flatMap(({ id }) => [row(id, "01", 1000), row(id, "08", 1250)]);
  rows.push(row("A", "30", 3000), row("B", "30", 2000));
  const result = savingsReports(
    { sites: all, metrics: [power, water], prices },
    rows,
    [month],
    "2026-12-15",
  );
  expect(overview(result)).toMatchObject({ total: 390, annual: 4680 });
  expect(result[0]!.strom.rows.filter((r) => r.comparable).map((r) => r.site.id)).toEqual([
    "A",
    "B",
  ]);
});

it("keeps the common morning checkpoint across unsynchronized readings at month-end", () => {
  const all = [...sites, { ...sites[0]!, id: "D" }, { ...sites[0]!, id: "E" }];
  const next = "2026-12";
  const december = (id: string, day: string, value: number, time = "06:00") => ({
    ...row(id, day, value, power, time),
    id: next + id + day,
    recorded_at: next + "-" + day + "T" + time + ":00+01:00",
  });
  const base = sites.flatMap(({ id }, i) => [
    row(id, "01", 100),
    row(id, "30", 1000),
    december(id, "14", i ? 2000 : 3000),
  ]);
  const evening = [row("A", "30", 1050, power, "17:00"), row("A", "30", 1100, power, "20:00")];
  const extra = december("A", "01", 1140);
  for (const additions of [
    evening,
    [...evening, extra],
    [extra, december("D", "01", 1000), december("E", "01", 1000)],
    [december("A", "01", 1140, "20:00"), december("B", "01", 1070), december("C", "01", 1070)],
  ]) {
    const data = [...base, ...additions].reverse();
    const reports = savingsReports(
      { sites: all, metrics: [power, water], prices },
      data,
      [month, next],
      "2026-12-15",
    );
    expect(reports.map((r) => r.total)).toEqual([0, 390]);
    expect(reports.map((r) => r.strom.rows[0]!.amount)).toEqual([900, 2000]);
    const opening = meterMonth(all, data, next, power).get("A")!.measured?.first;
    expect(opening).toEqual(meterMonth(all, data, month, power).get("A")!.measured?.last);
    expect(regionalMeter(regions, "Ost", power, next, data, prices).potential).toBe(390);
  }
});

it.each(["11-29", "11-30"])("counts extra stock after %s only once", (day) => {
  const soap = {
    ...power,
    id: "soap",
    label: "Seife",
    unit: "Flaschen",
    tariff: { standard: "10", branches: {} },
  };
  const stock = (id: string, day: string, value: number, time = "06:00"): SavingsReading => ({
    ...row(id, day, value),
    id: id + day + time,
    recorded_at: "2026-" + day + "T" + time + ":00+01:00",
    reading_type: "betriebsmittel",
    material_id: soap.id,
    unit: soap.unit,
  });
  const values = sites.flatMap(({ id }, i) => [
    stock(id, "11-01", 40),
    stock(id, day, 20),
    stock(id, "12-08", i ? 15 : 10),
  ]);
  values.push(stock("A", "11-30", 19, "20:00"));
  const reports = savingsReports(
    { sites, metrics: [power, water, soap] },
    values,
    [month, "2026-12"],
    "2026-12-15",
  );
  expect(reports.map((r) => r.materials[0]!.rows[0]!.amount)).toEqual([20, 10]);
  expect(reports.map((r) => r.materials[0]!.rows[0]!.stock!.value)).toEqual([19, 10]);
  expect(reports.map((r) => r.total)).toEqual([0, 50]);
});

it.each([
  [row("A", "29", 1200)],
  [row("A", "29", 1200), row("A", "30", 1400)],
  [row("A", "29", 1200), row("B", "30", 1300), row("C", "28", 1100)],
])("preserves the shared month boundary after additional readings on other days %#", (...extra) => {
  const values = sites.flatMap(({ id }, i) => [
    row(id, "01", 100),
    row(id, "27", 1000),
    { ...row(id, "14", i ? 2000 : 3000), recorded_at: "2026-12-14T06:00:00+01:00" },
  ]);
  values.push(...extra);
  const reports = savingsReports(
    { sites, metrics: [power, water], prices },
    values,
    [month, "2026-12"],
    "2026-12-15",
  );
  expect(reports.map((r) => r.total)).toEqual([0, 390]);
  expect(reports.map((r) => r.strom.rows[0]!.amount)).toEqual([900, 2000]);
  const prior = priorMeterReadings(values, "2026-12");
  const current = [...prior, ...values.filter((v) => v.recorded_at.startsWith("2026-12"))];
  expect(meterMonth(sites, current, "2026-12", power).get("A")!.measured?.first).toEqual(
    meterMonth(sites, values, month, power).get("A")!.measured?.last,
  );
  expect(regionalMeter(regions, "Ost", power, "2026-12", current, prices).potential).toBe(390);
});

it("does not shift an entire month when only the initial balance was shared", () => {
  const values = sites.flatMap(({ id }) => [row(id, "01", 100)]);
  values.push(row("A", "25", 200), row("B", "30", 400));
  expect(report(values).strom.rows.map((r) => r.amount)).toEqual([100, 300, null]);
});

it.each([
  ["2026-11", "2026-12", "30", "Liter"],
  ["2026-12", "2027-01", "31", "Liter"],
  ["2026-12", "2027-01", "31", ""],
])(
  "keeps the previous stock boundary in %s to %s despite a changed or absent peer (%s, %s)",
  (before, after, lastDay, changedUnit) => {
    const soap = {
      ...power,
      id: "soap",
      label: "Seife",
      unit: "Liter",
      tariff: { standard: "2", branches: {} },
      pastPrices: { Flaschen: { standard: "1", branches: {} } },
    };
    const stock = (id: string, day: string, value: number, unit = "Flaschen"): SavingsReading => ({
      ...row(id, day, value),
      recorded_at: day + "T06:00:00+01:00",
      reading_type: "betriebsmittel",
      material_id: soap.id,
      unit,
    });
    const points = sites.flatMap(({ id }) => [
      stock(id, before + "-01", 100),
      stock(id, before + "-28", 90),
    ]);
    points.push(
      stock("A", before + "-" + lastDay, 80),
      stock("B", before + "-" + lastDay, 89),
      stock("A", after + "-14", 70),
      stock("C", after + "-14", 85),
    );
    if (changedUnit) points.push(stock("B", after + "-14", 80, changedUnit));
    const reports = savingsReports(
      { sites, metrics: [power, water, soap], prices },
      points,
      [before, after],
      after + "-15",
    );
    const rows = reports.map((r) => r.materials[0]!.rows[0]!);
    expect(rows.map((r) => r.amount)).toEqual([20, 10]);
    expect(rows[1]!.measured?.first).toEqual(rows[0]!.measured?.last);
    expect(rows[1]!.consumption).toBeNull();
    expect(meterMonth(sites, points, after, soap).get("A")!.measured?.amount).toBe(10);
  },
);
