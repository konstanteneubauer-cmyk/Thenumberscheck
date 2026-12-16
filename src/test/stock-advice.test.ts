import { expect, it } from "vitest";
import { stockAdvice } from "@/lib/stock-advice";

const today = "2026-12-01";
const days = ["2026-09-01", "2026-10-01", "2026-11-01", today];
const rows = days.map((day) => ({
  site: "Nord",
  material: "soap",
  name: "Seife",
  value: 8,
  unit: "Flaschen",
  day,
  recorded_at: day + "T10:00:00Z",
  currentUnit: "Flaschen",
}));
it("flags a repeatedly unchanged stock and suggests a site with a recent stockout", () => {
  const target = rows.slice(-2).map((row, i) => ({ ...row, site: "West", value: i ? 0 : 3 }));
  expect(stockAdvice([...rows, ...target], today)).toMatchObject([
    { duration: 91, destinations: ["West"] },
  ]);
});
it("requires a stock history for both a source and a destination", () => {
  expect(stockAdvice([], today)).toEqual([]);
  expect(stockAdvice(rows.slice(-1), today)).toEqual([]);
  const isolatedZero = rows.slice(-1).map((row) => ({ ...row, site: "West", value: 0 }));
  expect(stockAdvice([...rows, ...isolatedZero], today)).toMatchObject([
    { duration: 91, destinations: [] },
  ]);
});
it("suppresses sparse, changed or stale counts", () => {
  const sparse = rows.filter((_, i) => i === 0 || i === rows.length - 1);
  expect(stockAdvice(sparse, today)).toHaveLength(0);
  expect(
    stockAdvice(
      rows.map((row, i) => (i === 1 ? { ...row, value: 7 } : row)),
      today,
    ),
  ).toHaveLength(0);
  expect(stockAdvice(rows, "2027-01-15")).toHaveLength(0);
});

it("excludes conflicting counts from sources and destinations regardless of their order", () => {
  const last = rows.at(-1)!;
  const duplicate = { ...last, recorded_at: today + "T11:00:00+01:00" };
  const conflict = { ...duplicate, value: 0 };
  expect(stockAdvice([conflict, ...rows], today)).toEqual([]);
  expect(stockAdvice([...rows, conflict], today)).toEqual([]);
  expect(stockAdvice([...rows, { ...duplicate, unit: "Kisten" }], today)).toEqual([]);
  expect(stockAdvice([...rows, duplicate], today)).toHaveLength(1);
  const destination = [rows[2]!, conflict, duplicate].map((row) => ({ ...row, site: "West" }));
  expect(stockAdvice([...rows, ...destination], today)).toMatchObject([{ destinations: [] }]);
});

it("keeps measurements at different times on the same day separate", () => {
  const target = [
    { ...rows.at(-1)!, site: "West" },
    { ...rows.at(-1)!, site: "West", value: 0, recorded_at: today + "T11:00:00Z" },
  ];
  expect(stockAdvice([...rows, ...target], today)).toMatchObject([{ destinations: ["West"] }]);
});

it("recognizes stock and transfer opportunities across singular and plural forms", () => {
  const source = rows.map((row, i) => ({ ...row, unit: i % 2 ? "Flasche" : "Flaschen" }));
  const target = rows.slice(-2).map((row, i) => ({ ...row, site: "West", value: i ? 0 : 3 }));
  expect(stockAdvice([...source, ...target], today)).toMatchObject([
    { duration: 91, destinations: ["West"] },
  ]);
});
