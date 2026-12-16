import { expect, it } from "vitest";
import {
  overview,
  peakSavingsDetail,
  savingsReports,
  type SavingsReading,
  type Settings,
} from "@/lib/savings-overview";
const sites = ["Innenstadt", "West", "Nord"].map((name, i) => ({
  name,
  id: name,
  area: String([100, 200, 250][i]),
  counts: { seats: String((i + 1) * 20) },
}));
const basis = { key: "seats", label: "Sitzplatz" };
const settings: Settings = {
  sites,
  prices: {
    strom: { standard: "0,24", branches: { Nord: "0,22" } },
    wasser: { standard: "1,30", branches: {} },
  },
  metrics: [
    { id: "strom", unit: "kWh", label: "Strom", basis: { key: "area", label: "m²" } },
    { id: "wasser", unit: "Liter", label: "Wasser", basis },
    {
      id: "soap",
      label: "Handseife",
      basis,
      unit: "Flaschen",
      tariff: { standard: "4,99", branches: { Innenstadt: "9,99" } },
    },
  ],
};
function samples(month: string, last: string) {
  const rows: SavingsReading[] = [];
  for (const [i, site] of sites.entries()) {
    for (const [type, unit, start, end] of [
      ["strom", "kWh", 0, [2500, 3900, 3500][i]!],
      ["wasser", "m³", 0, [39, 48, 69][i]!],
      ["betriebsmittel", "Flaschen", 7, 4],
    ] as const) {
      for (const [day, value] of [
        ["01", start],
        [last, end],
      ] as const) {
        rows.push({
          id: String(rows.length),
          branch_id: site.id,
          unit,
          reading_type: type,
          material_id: type === "betriebsmittel" ? "soap" : null,
          value,
          recorded_at: month + "-" + day + "T06:00:00Z",
        });
      }
    }
  }
  return rows;
}
it("includes closed months even when the last available reading predates month-end", () => {
  const data = savingsReports(
    settings,
    [
      ...samples("2026-10", "31"),
      ...samples("2026-11", "12").map((r) => ({
        ...r,
        id: "nov" + r.id,
        value: r.material_id
          ? r.value - 3
          : r.value +
            (r.reading_type === "strom" ? [2500, 3900, 3500] : [39, 48, 69])[
              sites.findIndex((s) => s.id === r.branch_id)
            ]!,
      })),
    ],
    ["2026-10", "2026-11"],
    "2026-12-01",
  );
  expect(data[0]!.strom.rows.map((r) => r.saving)).toEqual([264, 264, 0]);
  expect(data[0]!.values).toEqual([528, 23.4, 29.97]);
  expect(data[0]!.materials[0]!.rows[0]).toMatchObject({
    reach: 40,
    consumption: 19.98,
    purchase: 5,
    saving: 24.98,
  });
  expect(overview(data)).toMatchObject({ total: 1162.74, annual: 6976.44 });
  expect(overview(data).annualCount).toBe(2);
  expect(data[1]).toMatchObject({ closed: true, complete: false });
  expect(overview(data.slice(1))).toMatchObject({ annual: 6976.44, annualCount: 1 });
});
it("keeps unavailable values distinct from zero and leaves unpriced usage out of forecasts", () => {
  const month = "2026-10";
  const data = savingsReports(
    { ...settings, prices: {} },
    samples(month, "31"),
    [month],
    "2026-12-01",
  );
  expect(data[0]!.strom.rows[0]!.saving).toBeNull();
  expect(data[0]!.strom.total).toBeNull();
  expect(data[0]!.materials[0]?.total).toBe(29.97);
  expect(overview(data).annual).toBeNull();
  expect(overview(savingsReports(settings, [], [month], "2026-12-01")).total).toBeNull();
});

it("selects benchmarks independently and never counts a unit twice", () => {
  const month = "2026-10";
  const points = samples(month, "31");
  for (const point of points) {
    if (point.branch_id === "West" && point.recorded_at.startsWith(month + "-31")) {
      if (point.reading_type === "wasser") point.value = 40;
      if (point.material_id === "soap") point.value = 6;
    }
  }
  const [report] = savingsReports(settings, points, [month], "2026-12-01");
  expect(report!.strom.leader?.site.name).toBe("Nord");
  expect(report!.wasser.leader?.site.name).toBe("West");
  const article = report!.materials[0]!;
  expect(article.leader?.site.name).toBe("West");
  expect(article.rows[0]).toMatchObject({
    expected: 0.5,
    excess: 2.5,
    remaining: 0.5,
    purchase: 2.5,
  });
  expect(article.rows[1]!.saving).toBe(0);
});

it("includes the current amount after the first calendar close without intermediate rounding", () => {
  const months = ["2026-09", "2026-10", "2026-11", "2026-12"];
  const values = [
    [64.69, 7.05, 84.63],
    [198.91, 23.52, 113.32],
    [375.08, 26.34, 76.36],
    [6.87, 4.66, 43.11],
  ];
  const reports = savingsReports(settings, [], months, "2026-12-09");
  expect(overview(reports).annual).toBeNull();
  const result = overview(reports.map((report, i) => ({ ...report, values: values[i]! })));
  expect(result).toMatchObject({ total: 1024.54, annual: null, annualCount: 0 });
  const eligible = reports.map((report, i) => ({
    ...report,
    values: values[i]!,
    total: values[i]!.reduce((sum, v) => sum + v, 0),
    complete: i < 3,
  }));
  expect(overview(eligible)).toMatchObject({ total: 1024.54, annual: 3073.62, annualCount: 4 });
  expect(overview(eligible.slice(-1))).toMatchObject({ annual: null, annualCount: 0 });
});

it("unlocks on the first day of the next month even when a stock item cannot be compared", () => {
  const month = "2026-11";
  const readings = samples(month, "12").filter(
    (r) => !r.material_id || r.recorded_at.startsWith(month + "-01"),
  );
  const before = savingsReports(settings, readings, ["2026-10", month], "2026-11-30");
  expect(overview(before)).toMatchObject({ total: 551.4, annualCount: 0, annual: null });
  const after = savingsReports(settings, readings, [month, "2026-12"], "2026-12-01");
  expect(after[0]).toMatchObject({ closed: true, complete: false });
  expect(overview(after)).toMatchObject({
    annualBase: 551.4,
    annualCount: 1,
    annualMonths: [month],
    annual: 6616.8,
  });
});

it("opens the largest category amount even when another month's combined total is higher", () => {
  const [oct, nov] = savingsReports(settings, [], ["2026-10", "2026-11"], "2026-12-01");
  const reports = [
    { ...oct!, values: [0, 100, null], total: 100 },
    { ...nov!, values: [80, 60, null], total: 140 },
  ];
  expect(peakSavingsDetail(reports)).toEqual({ month: "2026-10", metricId: "wasser" });
  expect(peakSavingsDetail([nov!])).toBeUndefined();
});

it("uses all fourteen priced months across New Year, including a zero and the current month", () => {
  const months = Array.from({ length: 14 }, (_, i) =>
    new Date(Date.UTC(2025, 10 + i, 1)).toISOString().slice(0, 7),
  );
  const data = savingsReports(settings, [], months, "2026-12-16").map((report, i) => {
    const total = i === 0 ? 0 : i === 13 ? 20.03 : 10;
    return { ...report, total, values: [total, null, null] };
  });
  expect(overview(data)).toMatchObject({
    annualBase: 140.03,
    annualMonths: months,
    annualCount: 14,
    annual: 120.03,
  });
});
