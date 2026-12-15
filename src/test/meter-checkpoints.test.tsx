import { cleanup, render } from "@testing-library/react";
import { afterEach, expect, it } from "vitest";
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
  const { container } = render(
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
    const { container } = render(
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
  const { container } = render(
    <SavingsMeter report={snapshot} siteId="B" month={month} details={[]} />,
  );
  expect(container).toHaveTextContent("Vergleich vom 02.11.2026 bis 16.11.2026");
  expect(container).toHaveTextContent("Frühere Einzelablesungen");
});

it.each([["01", "06:00"], ["02", "06:00"]])(
  "keeps the common start after an earlier reading on November %s at %s",
  (day, time) => {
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
  },
);

it.each([32.011, 32.02])(
  "does not describe a small real difference as zero percent for %d",
  (value) => {
    const snapshot = report([
      row("A", "02", 0, water),
      row("A", "16", value, water),
      row("B", "02", 0, water),
      row("B", "16", 32.01, water),
    ]);
    const { container } = render(
      <SavingsMeter report={snapshot.wasser} siteId="A" month={month} details={[]} />,
    );
    expect(container).toHaveTextContent("< 0,1 % mehr");
    expect(container).not.toHaveTextContent("Zuerst prüfen");
  },
);
