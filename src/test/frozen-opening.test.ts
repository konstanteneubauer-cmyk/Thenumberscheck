import { expect, it, vi } from "vitest";
import { overview, savingsReports, type SavingsReading } from "@/lib/savings-overview";
import { archiveSettings } from "@/lib/site-comparison-data";
import { meterMonth, readingDetails, stockMonthLevels } from "@/lib/site-history";
import { countedStockValue } from "@/lib/stock-valuation";

vi.mock("@/integrations/supabase/client", () => ({ supabase: {} }));

const industry = "Restaurant / Gastronomie";
const company_id = "one";
const soap = {
  id: "soap",
  name: "Seife",
  company_id,
  unit: "Flaschen",
  active: true,
  tariff: { standard: "1", branches: { A: "2" } },
};
function period(month: string, seats: number[], readings: SavingsReading[]) {
  return {
    company_id,
    version: 2,
    month,
    legacy: false,
    readings,
    materials: [soap],
    setup: {
      company_id,
      industry,
      planned_branch_count: seats.length,
      use_regional_managers: false,
      use_branch_managers: false,
      other_capacity_label: "",
      current_step: 3,
      setup_completed: true,
      branch_drafts: {},
      metric_config: {
        industry,
        groups: { strom: true, wasser: true, betriebsmittel: true },
        prices: { wasser: { standard: "1,30", branches: {} } },
        items: [{ ...soap, group: "betriebsmittel", materialId: soap.id }],
      },
    },
    branches: seats.map((count, i) => ({
      id: "ABC"[i]!,
      company_id,
      name: "ABC"[i]!,
      city: null,
      area_sqm: 100,
      capacity_counts: { seats: count },
    })),
  };
}
function point(branch_id: string, day: string, value: number, unit = "m³"): SavingsReading {
  return {
    branch_id,
    id: day + branch_id + unit,
    recorded_at: "2027-" + day + "T06:00:00+01:00",
    value,
    unit,
    reading_type: unit === "m³" ? "wasser" : "betriebsmittel",
    material_id: unit === "m³" ? null : "soap",
  };
}
function archive(...months: ReturnType<typeof period>[]) {
  const current = "2027-03";
  return archiveSettings(
    company_id,
    "Test",
    { current, bridgeFrom: "2027-01", compact: true, months },
    current,
  );
}

it.each([
  [20, 0, 31],
  [0, 20, 25],
  [20, 40, 31],
] as const)(
  "does not lose or re-bill water when another location goes from %i to %i seats",
  (before, after, end) => {
    const jan = period(
      "2027-01",
      [20, 20, before],
      [
        point("A", "01-01", 0),
        point("A", "01-25", 10),
        point("A", "01-31", 20),
        point("B", "01-02", 0),
        point("B", "01-25", 5),
        point("C", "01-01", 0),
        point("C", "01-31", 10),
      ],
    );
    const feb = period(
      "2027-02",
      [20, 20, after],
      [point("A", "02-14", 30), point("B", "02-14", 15), point("C", "02-14", 20)],
    );
    const a = archive(feb, jan);
    const { settings, readings } = a.closedMonths[feb.month]!;
    const reports = savingsReports(
      { ...a, ...settings },
      [],
      [jan.month, feb.month],
      a.currentMonth + "-01",
    );
    const rows = reports.map((r) => r.wasser.rows.find((row) => row.site.id === "A")!);
    expect(rows[0]?.measured?.to).toBe("2027-01-" + end);
    expect(rows[1]?.measured?.from).toBe(rows[0]?.measured?.to);
    expect(rows[0]!.amount! + rows[1]!.amount!).toBe(30);
    expect(reports[1]!.wasser.rows.find((r) => r.site.id === "C")?.size).toBe(after);
    expect(
      meterMonth(settings.sites, readings, feb.month, reports[1]!.wasser.metric).get("A")?.measured
        ?.from,
    ).toBe(rows[0]?.measured?.to);
    // Expiry keeps the opening candidates and eligibility, including
    // locations that have never been assigned to a region.
    const current = "2028-03";
    const pruned = archiveSettings(
      company_id,
      "Test",
      {
        current,
        bridgeFrom: "2027-01",
        compact: true,
        months: [feb],
        openingSites: jan.branches,
        regional: [],
        industry,
        seed: [jan.readings[2]!, jan.readings[4]!, jan.readings[6]!].map(
          ({ branch_id, recorded_at, unit, value, material_id, reading_type }) => ({
            branch_id,
            material_id,
            reading_type,
            last: { recorded_at, unit, value },
          }),
        ),
        checks: [{ ...jan.readings[1]!, openingCandidate: true }],
      },
      current,
    );
    const old = savingsReports({ ...pruned, ...settings }, [], [feb.month], current + "-01");
    expect(old[0]!.wasser.rows.map((r) => [r.amount, r.saving])).toEqual(
      reports[1]!.wasser.rows.map((r) => [r.amount, r.saving]),
    );
  },
);
it("keeps the previous inventory boundary when an unassigned location reopens", () => {
  const jan = period(
    "2027-01",
    [10, 0],
    [
      point("A", "01-01", 100, "Flaschen"),
      point("A", "01-20", 90, "Flaschen"),
      point("A", "01-31", 80, "Flaschen"),
      point("B", "01-01", 100, "Flaschen"),
      point("B", "01-20", 90, "Flaschen"),
    ],
  );
  const feb = period(
    "2027-02",
    [10, 10],
    [point("A", "02-10", 70, "Flaschen"), point("B", "02-10", 70, "Flaschen")],
  );
  const a = archive(jan);
  const live = {
    ...archive(feb).closedMonths[feb.month]!.settings,
    currentMonth: feb.month,
    closedMonths: a.closedMonths,
  };
  const reports = savingsReports(
    live,
    [...jan.readings, ...feb.readings],
    [jan.month, feb.month],
    "2027-02-10",
  );
  expect(reports.map((r) => r.materials[0]?.rows[0]?.amount)).toEqual([20, 10]);
  expect(overview(reports)).toMatchObject({ total: 30, annual: 180 });
  const frozen = archive(jan, feb);
  expect(
    overview(savingsReports({ ...live, ...frozen }, [], [jan.month, feb.month], "2027-03-01")),
  ).toMatchObject({ total: 30, annual: 180 });
});

it("resolves singular and plural to one comparison and keeps other packaging separate", () => {
  const jan = period(
    "2027-01",
    [20, 20],
    [
      point("A", "01-07", 100, "Flasche"),
      point("A", "01-14", 80, "Flaschen"),
      point("B", "01-07", 100, "Flasche"),
      point("B", "01-14", 90, "Flasche"),
    ],
  );
  const { settings } = archive(jan).closedMonths[jan.month]!;
  const metric = settings.metrics.find((m) => m.id === soap.id)!;
  metric.tariff = { standard: "5", branches: { B: "3" } };
  const report = savingsReports(settings, jan.readings, [jan.month], "2027-01-14")[0]!
    .materials[0]!;
  expect(report.rows[0]).toMatchObject({ amount: 20, consumption: 50, purchase: 20, saving: 70 });
  expect(stockMonthLevels(jan.readings, jan.month, metric.unit).stocks.size).toBe(2);
  expect(
    readingDetails(settings.sites, jan.readings, metric, true).get("A")?.at(-1)?.stockChange,
  ).toBe(-20);
  expect(countedStockValue(settings, "B", "soap", jan.readings[3]!)).toEqual({
    rate: 3,
    value: 270,
  });
  const cartons = {
    ...metric,
    unit: "Kartons",
    pastPrices: { Flasche: metric.tariff },
    tariff: { standard: "99", branches: {} },
  };
  expect(
    countedStockValue({ ...settings, metrics: [cartons] }, "A", "soap", jan.readings[1]!),
  ).toEqual({ rate: 5, value: 400 });
  const changed = [...jan.readings, point("A", "01-15", 10, "Kartons")];
  expect(meterMonth(settings.sites, changed, jan.month, cartons).get("A")?.measured).toBeNull();
});

it("retains assigned branch eligibility from an older compact rollover", () => {
  const prior = period("2027-01", [10, 0, 20], []);
  const feb = period("2027-02", [10, 20, 0], []);
  const archive = archiveSettings(
    company_id,
    "Test",
    {
      current: "2028-03",
      bridgeFrom: "2027-01",
      compact: true,
      months: [feb],
      industry,
      regional: prior.branches.slice(1),
    },
    "2028-03",
  );
  const { metrics, sites } = archive.closedMonths[feb.month]!.settings;
  expect(metrics[1]?.openingSites?.map((row) => row.counts["seats"])).toEqual(["10", "0", "20"]);
  expect(metrics[1]?.regionalOpeningSites?.map((row) => row.id)).toEqual(["B", "C"]);
  expect(sites.map((row) => row.counts["seats"])).toEqual(["10", "20", "0"]);
});

it("distinguishes PostgreSQL instants within the same millisecond in comparison and history", () => {
  const jan = period("2027-01", [10], []);
  const { settings } = archive(jan).closedMonths[jan.month]!;
  const metric = settings.metrics.find((m) => m.id === "wasser")!;
  const points = [100, 120]
    .map((value, index) => ({
      ...point("A", "01-07", value),
      id: String(index),
      recorded_at: "2027-01-07T06:00:00.12345" + index + "+01:00",
    }))
    .reverse();
  expect(meterMonth(settings.sites, points, jan.month, metric).get("A")?.measured?.amount).toBe(
    20000,
  );
  expect(readingDetails(settings.sites, points, metric, false).get("A")?.at(-1)?.amount).toBe(20);
});
