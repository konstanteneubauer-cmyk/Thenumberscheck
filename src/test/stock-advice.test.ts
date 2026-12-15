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
