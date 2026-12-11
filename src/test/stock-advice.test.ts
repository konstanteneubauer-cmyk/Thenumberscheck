import { expect, it } from "vitest";
import { stockAdvice } from "@/lib/stock-advice";

const days = ["2026-09-01","2026-10-01","2026-11-01","2026-12-01"];
const rows = days.map(day => ({site:"Nord", material:"soap", name:"Seife", value:8, unit:"Flaschen", day}));
it("flags a repeatedly unchanged stock and suggests a site with a recent stockout", () => {
  const target = rows.slice(-2).map((row, i) => ({...row, site:"West", value:i ? 0 : 3}));
  expect(stockAdvice([...rows,...target], days[3]!)).toMatchObject([{duration:91, destinations:["West"]}]);
});
it("suppresses sparse, changed or stale counts", () => {
  expect(stockAdvice([rows[0]!,rows[3]!],days[3]!)).toHaveLength(0);
  expect(stockAdvice(rows.map((row,i) => i===1 ? {...row,value:7}:row),days[3]!)).toHaveLength(0);
  expect(stockAdvice(rows,"2027-01-15")).toHaveLength(0);
});
