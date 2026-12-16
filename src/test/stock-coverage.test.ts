import { expect, it } from "vitest";
import { coverageAt, stockSummary, transferOptions } from "@/lib/stock-advice";
import { weeklyReadings } from "@/lib/weekly-readings";

const today = "2026-12-15";
const now = Date.parse(today + "T06:00:00+01:00");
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
  expect(coverageAt(items.snapshot().get("soap"), now)).toBe(0);
  items.add({ ...prior, value: 81 });
  expect(coverageAt(items.snapshot().get("soap"), now)).toBeNull();
  expect(items.complete(wanted, Date.parse(prior.recorded_at) - 1)).toBe(true);
});

it("does not extrapolate a delivery, a change of unit or a very short interval", () => {
  const last = count(today, 5);
  for (const before of [
    count("2026-12-08", 2),
    count("2026-12-08", 15, "Liter"),
    count("2026-12-14", 20),
  ]) {
    expect(coverageAt(snapshot(before, last).get("soap"), now)).toBeNull();
    expect(coverageAt(snapshot(last, before).get("soap"), now)).toBeNull();
  }
});

it("excludes stale donors and sites with their own impending shortage", () => {
  const scarce = { site: "Nord", readings: snapshot(count("2026-12-08", 100), count(today, 20)) };
  const available = { site: "West", readings: snapshot(count(today, 9), count("2026-12-08", 10)) };
  const old = { site: "Ost", readings: snapshot(count("2026-11-09", 200)) };
  const need = count(today, 0);
  expect(coverageAt(available.readings.get("soap"), now)).toBe(63);
  expect(transferOptions([old, scarce, available], "soap", need, now).donors).toMatchObject([
    { site: "West", reading: { value: 9 } },
  ]);
  expect(transferOptions([scarce], "soap", need, now).donors).toEqual([]);
  expect(transferOptions([old], "soap", need, now).note).toContain("veraltet");
  expect(transferOptions([available], "soap", count("2026-11-09", 0), now).donors).toEqual([]);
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
  expect(coverageAt(stock.get("soap"), now)).toBe(7);
  const need = count(today, 0, "Liter");
  expect(transferOptions([{ site: "West", readings: stock }], "soap", need, now).donors).toEqual(
    [],
  );
  const more = snapshot(prior, count(today, 0.6001, "Liter"));
  expect(coverageAt(more.get("soap"), now)).toBeGreaterThan(7);
  expect(
    transferOptions([{ site: "West", readings: more }], "soap", need, now).donors,
  ).toHaveLength(1);
});

it("recognizes singular and plural of the same unit when estimating a donor's own needs", () => {
  const prior = count("2026-12-08", 30, "Flaschen");
  const stock = snapshot(prior, count(today, 15, "Flasche"));
  expect(coverageAt(stock.get("soap"), now)).toBe(7);
  expect(
    transferOptions([{ site: "West", readings: stock }], "soap", count(today, 0), now).donors,
  ).toEqual([]);
});

it("uses elapsed minutes across Berlin midnight instead of aging a fresh count by one day", () => {
  const reading = (day: string, value: number) => ({
    ...count(day, value),
    recorded_at: day + "T23:59:00+01:00",
  });
  const stock = snapshot(reading("2026-12-07", 8), reading("2026-12-14", 1)).get("soap");
  expect(coverageAt(stock, Date.parse(today + "T00:01:00+01:00"))).toBeCloseTo(1438 / 1440, 9);
  expect(coverageAt(stock, Date.parse(today + "T23:59:00+01:00"))).toBe(0);
});

it("rechecks a donor's own seven-day needs as time passes without another count", () => {
  const reading = (day: string, value: number) => ({
    ...count(day, value),
    recorded_at: day + "T00:01:00+01:00",
  });
  const readings = snapshot(reading("2026-12-08", 29), reading(today, 15));
  const options = (time: string) =>
    transferOptions(
      [{ site: "Nord", readings }],
      "soap",
      reading(today, 0),
      Date.parse(today + "T" + time + "+01:00"),
    );
  expect(options("12:00:59").donors).toHaveLength(1);
  expect(options("12:01:00").donors).toHaveLength(0);
  expect(options("23:59:00").note).toContain("selbst");
});

it.each([
  [
    "2026-03-29",
    "2026-03-28T12:00:00+01:00",
    "2026-03-21T12:00:00+01:00",
    "2026-03-29T12:00:00+02:00",
    23,
  ],
  [
    "2026-10-25",
    "2026-10-24T12:00:00+02:00",
    "2026-10-17T12:00:00+02:00",
    "2026-10-25T12:00:00+01:00",
    25,
  ],
] as const)(
  "counts the actual hours across the time change on %s",
  (day, last, earlier, check, hours) => {
    const items = stockSummary<Count>(day);
    items.add({ ...count(day, 14), recorded_at: earlier });
    items.add({ ...count(day, 7), recorded_at: last });
    expect(coverageAt(items.snapshot().get("soap"), Date.parse(check))).toBeCloseTo(
      7 - hours / 24,
      9,
    );
  },
);
