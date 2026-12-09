import { expect, it } from "vitest";
import {
  overview,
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
it("sums positive excess at local rates and purchasing savings once, excluding incomplete months from annualisation", () => {
  const data = savingsReports(
    settings,
    [...samples("2026-10", "31"), ...samples("2026-11", "12")],
    ["2026-10", "2026-11"],
    "2026-12-01",
  );
  expect(data[0]!.strom.rows.map((r) => r.saving)).toEqual([168, 72, 0]);
  expect(data[0]!.values).toEqual([240, 16.9, 15]);
  expect(data[0]!.materials[0]!.rows[0]!.reach).toBe(40);
  expect(overview(data)).toMatchObject({ total: 543.8, base: 271.9, annual: 3262.8 });
  expect(overview(data.slice(1)).annual).toBeNull();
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
  expect(overview(data).annual).toBeNull();
  expect(overview(savingsReports(settings, [], [month], "2026-12-01")).total).toBeNull();
});
