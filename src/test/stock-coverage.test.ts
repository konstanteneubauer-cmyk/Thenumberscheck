import { expect, it } from "vitest";
import { stockSummary, transferOptions } from "@/lib/stock-advice";
import { weeklyReadings } from "@/lib/weekly-readings";

const today = "2026-12-15";
const count = (day: string, value: number, unit = "Flaschen") => ({
  material_id: "soap",
  recorded_at: day + "T06:00:00+01:00",
  unit,
  value,
});
type Count = ReturnType<typeof count>;
function snapshot(...rows: Count[]) {
  const result = stockSummary<Count>(today);
  rows.forEach(result.add);
  return result.snapshot();
}

it("keeps the previous instant open across page boundaries and rejects contradictory values", () => {
  const items = stockSummary<Count>(today);
  const wanted = new Set(["soap"]);
  const prior = count("2026-12-07", 80);
  items.add(count("2026-12-14", 10));
  items.add(prior);
  expect(items.complete(wanted, Date.parse(prior.recorded_at))).toBe(false);
  expect(items.snapshot().get("soap")?.coverage).toBe(0);
  items.add({ ...prior, value: 81 });
  expect(items.snapshot().get("soap")?.coverage).toBeNull();
  expect(items.complete(wanted, Date.parse(prior.recorded_at) - 1)).toBe(true);
});

it("does not extrapolate a delivery, a change of unit or a very short interval", () => {
  const last = count(today, 5);
  for (const before of [
    count("2026-12-08", 2),
    count("2026-12-08", 15, "Liter"),
    count("2026-12-14", 20),
  ]) {
    expect(snapshot(before, last).get("soap")?.coverage).toBeNull();
    expect(snapshot(last, before).get("soap")?.coverage).toBeNull();
  }
});

it("excludes stale donors and sites with their own impending shortage", () => {
  const scarce = { site: "Nord", readings: snapshot(count("2026-12-08", 100), count(today, 20)) };
  const available = { site: "West", readings: snapshot(count(today, 9), count("2026-12-08", 10)) };
  const old = { site: "Ost", readings: snapshot(count("2026-11-09", 200)) };
  const need = count(today, 0);
  expect(available.readings.get("soap")?.coverage).toBe(63);
  expect(transferOptions([old, scarce, available], "soap", need, today).donors).toMatchObject([
    { site: "West", reading: { value: 9 } },
  ]);
  expect(transferOptions([scarce], "soap", need, today).donors).toEqual([]);
  expect(transferOptions([old], "soap", need, today).note).toContain("veraltet");
  expect(transferOptions([available], "soap", count("2026-11-09", 0), today).donors).toEqual([]);
});

it("requires a fresh count in the configured unit after a change", () => {
  const site = { id: "nord", name: "Nord" };
  const old = count("2026-12-14", 5);
  function status(unit: string, ...rows: Count[]) {
    const plan = {
      weekday: 1,
      strom: true,
      wasser: false,
      materials: [{ id: "soap", label: "Seife", unit }],
    };
    const source = {
      stocks: new Map([[site.id, snapshot(...rows)]]),
      points: [
        {
          ...count(today, 120, "kWh"),
          id: "power",
          branch_id: site.id,
          material_id: null,
          reading_type: "strom",
        },
      ],
    };
    return weeklyReadings([site], plan, source, today).rows[0]!;
  }
  expect(status("Flasche", old)).toMatchObject({ status: "Vollständig", counted: 1 });
  expect(status("Liter", old)).toMatchObject({
    status: "Teilweise",
    counted: 0,
    missing: ["Seife (bisher Flaschen, jetzt in Liter erneut zählen)"],
  });
  expect(status("Liter", old, count(today, 0, "Liter"))).toMatchObject({
    status: "Vollständig",
    counted: 1,
    missing: [],
  });
});

it("keeps a seven-day supply of fractional litres out of the donor list", () => {
  const prior = count("2026-12-08", 1.2, "Liter");
  const stock = snapshot(prior, count(today, 0.6, "Liter"));
  expect(stock.get("soap")?.coverage).toBe(7);
  const need = count(today, 0, "Liter");
  expect(transferOptions([{ site: "West", readings: stock }], "soap", need, today).donors).toEqual(
    [],
  );
  const more = snapshot(prior, count(today, 0.6001, "Liter"));
  expect(more.get("soap")?.coverage).toBeGreaterThan(7);
  expect(
    transferOptions([{ site: "West", readings: more }], "soap", need, today).donors,
  ).toHaveLength(1);
});

it("recognizes singular and plural of the same unit when estimating a donor's own needs", () => {
  const prior = count("2026-12-08", 30, "Flaschen");
  const stock = snapshot(prior, count(today, 15, "Flasche"));
  expect(stock.get("soap")?.coverage).toBe(7);
  expect(
    transferOptions([{ site: "West", readings: stock }], "soap", count(today, 0), today).donors,
  ).toEqual([]);
});
