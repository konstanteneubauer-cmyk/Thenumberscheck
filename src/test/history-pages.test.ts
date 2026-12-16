import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { loadSiteHistory } from "@/lib/history-pages";
import { latestStock } from "@/lib/latest-stock";
import { weeklyReadings } from "@/lib/weekly-readings";
import { readingMillis } from "@/lib/reading-time";

const { loadSiteReadings } = vi.hoisted(() => ({ loadSiteReadings: vi.fn() }));
vi.mock("@/lib/company-readings", () => ({ loadSiteReadings }));

const site = { id: "nord", name: "Nord" };
const plan = {
  weekday: 1,
  strom: true,
  wasser: false,
  materials: [{ id: "soap", label: "Seife", unit: "Flaschen" }],
};
const today = "2026-12-15";
const signal = new AbortController().signal;
const first = {
  id: "first",
  branch_id: site.id,
  reading_type: "betriebsmittel",
  material_id: "soap",
  unit: "Flaschen",
  recorded_at: "2026-12-15T05:30:00.123450Z",
  value: 100,
};
const last = { ...first, id: "last", recorded_at: "2026-12-15T05:30:00.123451Z", value: 120 };

beforeEach(() => {
  vi.setSystemTime(new Date("2026-12-15T06:00:00Z"));
  loadSiteReadings.mockReset();
});
afterEach(() => vi.useRealTimers());

it("verwirft verschobene Seiten auch bei Bestandsberechnungen und baut diese neu auf", async () => {
  const corrected = { ...last, value: 10, recorded_at: "2026-12-10T12:15:00Z" };
  loadSiteReadings
    .mockResolvedValueOnce({ readings: [last], next: last })
    .mockResolvedValueOnce({ readings: [first, corrected], next: null })
    .mockResolvedValueOnce({ readings: [first, corrected], next: null });
  const result = await latestStock(site.id, ["soap"], today, signal);
  expect(result.get("soap")?.reading?.id).toBe(first.id);
  expect(loadSiteReadings).toHaveBeenCalledTimes(3);
});

it("zeigt bei wiederholter Verschiebung der Folgeseite keine verfälschten Ergebnisse", async () => {
  loadSiteReadings.mockImplementation(async (_site, cursor) =>
    cursor
      ? { readings: [], next: null }
      : { readings: [last], next: { ...last, expected: first } },
  );
  await expect(loadSiteHistory(site.id, "betriebsmittel", signal)).rejects.toThrow("erneut laden");
  expect(loadSiteReadings).toHaveBeenCalledTimes(4);
});

it("unterscheidet Mikrosekunden in Ampel und Bestand und erkennt echte Konflikte weiterhin", async () => {
  loadSiteReadings.mockResolvedValue({ readings: [last, first], next: null });
  const summary = await latestStock(site.id, ["soap"], today, signal);
  expect(summary.get("soap")?.reading?.value).toBe(120);
  const meters = [first, last].map((row) => ({
    ...row,
    id: "meter-" + row.id,
    reading_type: "strom",
    material_id: null,
    unit: "kWh",
  }));
  const points = [first, last, ...meters];
  const source = { points, stocks: new Map([[site.id, summary]]) };
  const status = () => weeklyReadings([site], plan, source, today).rows[0]!;
  expect(status()).toMatchObject({ status: "Vollständig", counted: 1 });
  points.push({
    ...last,
    unit: "Flasche",
    id: "copy",
    recorded_at: "2026-12-15T06:30:00.123451+01:00",
  });
  expect(status().status).toBe("Vollständig");
  points.push({ ...last, value: 119, id: "conflict" });
  expect(status().status).toBe("Prüfen");
  expect(readingMillis("2026-12-14T23:59:59.999999Z")).toBeLessThan(
    Date.parse("2026-12-15T00:00:00Z"),
  );
});

it("verwendet bei vorgehender Geräteuhr den aktuellen Stand bis zur tatsächlichen Messzeit", async () => {
  const future = { ...last, recorded_at: "2026-12-15T06:04:00Z" };
  loadSiteReadings.mockResolvedValue({ readings: [future, first], next: null });
  const summary = await latestStock(site.id, ["soap"], today, signal);
  expect(summary.get("soap")?.reading?.value).toBe(100);
  const source = {
    points: [{ ...future, reading_type: "strom", unit: "kWh", material_id: null }],
    stocks: new Map([[site.id, summary]]),
  };
  expect(weeklyReadings([site], plan, source, today).rows[0]?.strom).toBe(false);
  vi.setSystemTime(new Date(future.recorded_at));
  expect(weeklyReadings([site], plan, source, today).rows[0]?.strom).toBe(true);
});

it("sortiert die nach unveränderlicher ID geladenen Seiten zuletzt nach genauer Ablesezeit", async () => {
  const cursor = { ...first, expected: last };
  loadSiteReadings
    .mockResolvedValueOnce({ readings: [first], next: cursor })
    .mockResolvedValueOnce({ readings: [last], next: null });
  const result = await loadSiteHistory(site.id, "betriebsmittel", signal);
  expect(result).toEqual([last, first]);
  expect(loadSiteReadings).toHaveBeenLastCalledWith(site.id, cursor, "betriebsmittel");
});
