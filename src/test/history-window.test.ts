import { expect, it } from "vitest";
import { firstHistoryMonth, historyStartIso, inHistoryWindow } from "@/lib/history-window";
import { monthOptions } from "@/lib/site-comparison";

it.each([
  ["2026-12", "2025-11", "2025-10-31T23:00:00.000Z"],
  ["2027-01", "2025-12", "2025-11-30T23:00:00.000Z"],
  ["2026-08", "2025-07", "2025-06-30T22:00:00.000Z"],
  ["2025-03", "2024-02", "2024-01-31T23:00:00.000Z"],
])("keeps exactly 14 Berlin months through %s", (current, first, cutoff) => {
  expect(firstHistoryMonth(current)).toBe(first);
  expect(monthOptions(current, first)).toHaveLength(14);
  expect(historyStartIso(current)).toBe(cutoff);
  expect(inHistoryWindow(cutoff, current)).toBe(true);
  expect(inHistoryWindow(new Date(Date.parse(cutoff) - 1).toISOString(), current)).toBe(false);
  expect(inHistoryWindow("invalid", current)).toBe(false);
});

it("rolls the cutoff on the Berlin new year, even when UTC is still in December", () => {
  const opening = "2025-11-30T22:59:59Z";
  const january = "2026-12-31T23:00:00Z";
  expect(inHistoryWindow(opening, "2026-12")).toBe(true);
  expect(inHistoryWindow(opening, "2027-01")).toBe(false);
  expect(inHistoryWindow(january, "2026-12")).toBe(false);
  expect(inHistoryWindow(january, "2027-01")).toBe(true);
});
