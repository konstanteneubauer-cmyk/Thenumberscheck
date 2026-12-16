import { readingDetails } from "@/lib/site-history";
import { expect, it, vi } from "vitest";
import { archiveSettings } from "@/lib/site-comparison-data";
import { settingsForMonth } from "@/lib/month-archive";
import { overview, savingsReports, type SavingsReading } from "@/lib/savings-overview";

vi.mock("@/integrations/supabase/client", () => ({ supabase: {} }));

const industry = "Restaurant / Gastronomie";
const company_id = "one";
const sites = ["a", "b"];
const branches = sites.map((id) => ({
  id,
  company_id,
  name: id,
  city: null,
  area_sqm: 100,
  capacity_counts: { seats: 20 },
}));
const soap = { id: "soap", name: "Handseife", company_id, unit: "Flaschen", active: true };
const setup = {
  company_id,
  industry,
  planned_branch_count: 2,
  use_regional_managers: true,
  use_branch_managers: false,
  other_capacity_label: "",
  current_step: 3,
  setup_completed: true,
  branch_drafts: { regions: [{ name: "Harz", branchIds: sites }] },
  metric_config: {
    industry,
    groups: { strom: true, wasser: true, betriebsmittel: true },
    prices: {
      strom: { standard: "0,39", branches: { a: "0,24" } },
      wasser: { standard: "1,30", branches: {} },
    },
    items: [
      {
        ...soap,
        group: "betriebsmittel",
        materialId: soap.id,
        tariff: { standard: "5", branches: {} },
      },
    ],
  },
};
function point(day: string, id: string, value: number, type = "strom"): SavingsReading {
  return {
    id: day + id + type,
    branch_id: id,
    recorded_at: day + "T06:00:00+01:00",
    reading_type: type,
    value,
    material_id: type === "betriebsmittel" ? soap.id : null,
    unit: type === "betriebsmittel" ? "Flaschen" : type === "strom" ? "kWh" : "m³",
  };
}
function period(month: string, readings: SavingsReading[], legacy = false) {
  return { company_id, version: 1, month, setup, materials: [soap], branches, legacy, readings };
}
const closed = period(
  "2026-12",
  sites.flatMap((id) => [
    point("2026-12-01", id, 0),
    point("2026-12-31", id, id === "a" ? 2000 : 1000),
    point("2026-12-01", id, 10, "wasser"),
    point("2026-12-31", id, id === "a" ? 30 : 20, "wasser"),
    point("2026-12-01", id, 10, "betriebsmittel"),
    point("2026-12-31", id, id === "a" ? 6 : 8, "betriebsmittel"),
  ]),
);
function parse(months = [closed]) {
  return archiveSettings(
    company_id,
    "Test",
    { current: "2027-01", bridgeFrom: "2027-01", months },
    "2027-01",
  );
}
it("keeps a fully priced version-one close independent of the live company and missing source rows", () => {
  const archive = parse();
  const frozen = archive.closedMonths["2026-12"]!.settings;
  const settings = {
    ...archive,
    sites: [],
    metrics: [],
    prices: { strom: { standard: "1,00", branches: {} } },
  };
  const reports = savingsReports(settings, [], ["2026-12"], "2027-01-05");
  expect(reports[0]).toMatchObject({
    closed: true,
    complete: true,
    values: [240, 13, 10],
    total: 263,
  });
  expect(overview(reports).annual).toBe(3156);
  expect(frozen.regions[0]?.sites).toHaveLength(2);
  expect(frozen.readingPlan.materials[0]?.unit).toBe("Flaschen");
  expect(settingsForMonth(settings, "2026-11").sites).toEqual([]);
});
it("counts the interval up to the first local reading exactly once, in the new month", () => {
  const archive = parse();
  const live = { ...archive.closedMonths["2026-12"]!.settings, ...archive };
  const jan = sites.map((id) => point("2027-01-01", id, id === "a" ? 2200 : 1100));
  const result = savingsReports(
    live,
    [...closed.readings, ...jan],
    ["2026-12", "2027-01"],
    "2027-01-01",
  );
  expect(result.map((r) => r.strom.total)).toEqual([240, 24]);
  expect(result[1]?.strom.rows[0]?.amount).toBe(200);
  expect(result[1]?.strom.rows[0]?.measured?.from).toBe("2026-12-31");
});
it("keeps a legacy closing at its original value after the corresponding live reading changes", () => {
  const month = period(
    "2026-11",
    sites.flatMap((id) => [
      point("2026-11-01", id, 0),
      point("2026-11-30", id, id === "a" ? 1800 : 900),
      point("2026-12-01", id, id === "a" ? 2000 : 1000),
    ]),
    true,
  );
  const a = parse([month]);
  const reports = savingsReports(
    { ...a, ...a.closedMonths["2026-11"]!.settings },
    [point("2026-12-01", "a", 2200)],
    ["2026-11"],
    "2027-01-01",
  );
  expect(reports[0]?.strom.total).toBe(240);
  expect(reports[0]?.strom.rows[0]?.amount).toBe(2000);
});
it("fails closed on incorrect company, period, version or leaked next-month rows", () => {
  for (const bad of [
    { company_id: "other" },
    { month: "2027-01" },
    { version: 2 },
    { readings: [point("2027-01-01", "a", 150)] },
    { readings: [point("2026-12-31", "unassigned", 0)] },
    { setup: { ...setup, company_id: "other" } },
    { branches: [{ ...branches[0]!, company_id: "other" }] },
  ]) {
    expect(() => parse([{ ...closed, ...bad }])).toThrow(/Monatsabschluss/);
  }
  expect(() => parse([closed, closed])).toThrow(/Monatsabschluss/);
});

const compactPeriod = (...args: Parameters<typeof period>) => ({ ...period(...args), version: 2 });

it("uses the frozen regional members when opening a compact archived month, even after expiry", () => {
  const prior = compactPeriod(
    "2027-01",
    sites.map((id) => point("2027-01-31", id, 10)),
  );
  const current = {
    ...compactPeriod(
      "2027-02",
      sites.map((id) => point("2027-02-14", id, 12)),
    ),
    setup: { ...setup, branch_drafts: { regions: [{ name: "Neu", branchIds: ["b"] }] } },
  };
  const full = archiveSettings(
    company_id,
    "Test",
    {
      current: "2027-03",
      bridgeFrom: "2027-01",
      compact: true,
      months: [current, prior],
    },
    "2027-03",
  );
  const expired = archiveSettings(
    company_id,
    "Test",
    {
      current: "2028-03",
      bridgeFrom: "2027-01",
      compact: true,
      months: [current],
      regional: branches,
      industry,
    },
    "2028-03",
  );
  for (const archive of [full, expired]) {
    const { settings } = archive.closedMonths["2027-02"]!;
    expect(settings.regions[0]?.sites.map((s) => s.id)).toEqual(["b"]);
    for (const metric of settings.metrics.slice(0, 2)) {
      expect(metric.regionalOpeningSites?.map((s) => s.id)).toEqual(sites);
    }
  }
});

it("keeps all four +100% alerts when closing March and after pruning the December reference month", () => {
  const points = Array.from({ length: 16 }, (_, i) =>
    point(
      new Date(Date.UTC(2026, 11, 7 + i * 7)).toISOString().slice(0, 10),
      "a",
      70 * Math.min(i, 3) + 140 * Math.max(0, i - 3),
    ),
  );
  const months = ["2026-12", "2027-01", "2027-02", "2027-03"].map((month) =>
    compactPeriod(
      month,
      points.filter((p) => p.recorded_at.startsWith(month)),
    ),
  );
  const { recorded_at, unit, value } = points[3]!;
  const seed = [
    {
      branch_id: "a",
      reading_type: "strom",
      material_id: null,
      last: { recorded_at, unit, value },
      rates: [10, 10, 10],
    },
  ];
  for (const [current, pruned] of [
    ["2027-04", false],
    ["2028-02", true],
  ] as const) {
    const archive = archiveSettings(
      company_id,
      "Test",
      {
        current,
        bridgeFrom: "2027-01",
        compact: true,
        months: pruned ? months.slice(1) : months,
        seed: pruned ? seed : [],
      },
      current,
    );
    const { settings, readings } = archive.closedMonths["2027-03"]!;
    const march = readingDetails(settings.sites, readings, settings.metrics[0]!, false)
      .get("a")!
      .filter((d) => d.day.startsWith("2027-03"));
    expect(march.map((d) => [d.amount, d.highUsageDifference])).toEqual(Array(4).fill([140, 1]));
    expect(seed[0]!.rates).toEqual([10, 10, 10]);
  }
});

it("retains a shared opening even when it is now the earliest stored checkpoint", () => {
  const prior = sites.map((id) => point("2026-12-25", id, 100));
  const last = [point("2026-12-31", "a", 120), prior[1]!];
  const archived = archiveSettings(
    company_id,
    "Test",
    {
      current: "2028-02",
      bridgeFrom: "2027-01",
      compact: true,
      months: [
        compactPeriod(
          "2027-01",
          sites.map((id) => point("2027-01-14", id, id === "a" ? 200 : 150)),
        ),
      ],
      seed: last.map(({ branch_id, recorded_at, value, unit }) => ({
        branch_id,
        reading_type: "strom",
        material_id: null,
        last: { recorded_at, value, unit },
        rates: [],
      })),
      checks: [{ ...prior[0]!, openingCandidate: true }],
    },
    "2028-02",
  );
  const report = savingsReports(
    { ...archived, ...archived.closedMonths["2027-01"]!.settings },
    [],
    ["2027-01"],
    "2028-02-01",
  )[0]!;
  expect(report.strom.rows[0]?.measured?.from).toBe("2026-12-25");
  expect(report.strom.rows.map((r) => r.amount)).toEqual([100, 50]);
});

it("retains the original warning reference on a legacy close, without duplicating source rows", () => {
  const fall = compactPeriod(
    "2026-10",
    [1, 8, 15, 22, 29].map((d, i) => point("2026-10-" + String(d).padStart(2, "0"), "a", 70 * i)),
    true,
  );
  const old = compactPeriod("2026-11", [point("2026-11-05", "a", 420)], true);
  const settled = archiveSettings(
    company_id,
    "Test",
    {
      current: "2026-12",
      bridgeFrom: "2027-01",
      compact: true,
      months: [
        fall,
        {
          ...old,
          initialRates: [
            {
              branch_id: "a",
              reading_type: "strom",
              material_id: null,
              rates: [20, 20, 20],
              hasLast: true,
            },
          ],
        },
      ],
    },
    "2026-12",
  );
  const { settings, readings } = settled.closedMonths["2026-11"]!;
  const rows = readingDetails(settings.sites, readings, settings.metrics[0]!, false).get("a")!;
  expect(rows).toHaveLength(1);
  expect(rows[0]).toMatchObject({ amount: 140, highUsageDifference: null });
});
