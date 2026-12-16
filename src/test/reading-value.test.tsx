import { afterEach, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { ReadingHistory } from "@/components/reading-form";
import { RecentReadings } from "@/components/recent-readings";
import { formatReadingValue, parseReadingValue, validateReadingAmount } from "@/lib/reading-value";
import { validateReading } from "@/lib/reader-workspace";

vi.mock("@/integrations/supabase/client", () => ({ supabase: {} }));
const recent = vi.hoisted(() => vi.fn());
vi.mock("@/lib/live-reading", () => ({ recentReceived: recent }));

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

it.each(["Stück", "Flaschen", "Kartons", "Spender", "liter", "KG"])(
  "allows only whole stock counts in %s",
  (unit) => {
    const test = (value: string) =>
      validateReadingAmount({ value, unit, readingType: "betriebsmittel" });
    for (const value of ["0", "1.675", "1.675,00", "2,000", "1.000.000.000"]) {
      expect(test(value)).toBeNull();
    }
    for (const value of ["1,5", "1.5", "1.675,33", ",5", "0.125", "1,00000000000000001"]) {
      expect(test(value)).toContain("ganze Zahlen");
    }
  },
);

it.each(["kg", "Liter"])("accepts fractional counts for %s", (unit) => {
  const stock = {
    value: "1.675,33375",
    unit,
    readingType: "betriebsmittel" as const,
    recordedAt: new Date().toISOString(),
    materialId: "test",
    note: "",
  };
  expect(validateReading(stock)).toBeNull();
  expect(validateReading({ ...stock, unit: "Flaschen" })).toContain("ganze Zahlen");
});

it("shows the number-only instruction for input with a unit", () => {
  expect(validateReadingAmount({ readingType: "strom", value: "1.675,33 kWh" })).toContain(
    "ohne Einheit",
  );
});

it.each([
  [1675.33, "1.675,33"],
  ["1675.33375", "1.675,33375"],
  [0.0000001234, "0,0000001234"],
  [0, "0"],
  [1.623, "1,623"],
  [123456789.12345, "123.456.789,12345"],
] as const)("formats measured value %s without losing digits", (value, label) => {
  expect(formatReadingValue(value)).toBe(label);
  expect(parseReadingValue(label)).toBe(Number(value));
});

it("shows the same precise reading in reader history and the latest arrivals", async () => {
  const reading = {
    id: "reading",
    reading_type: "strom" as const,
    value: 1675.33375,
    unit: "kWh",
    recorded_at: new Date().toISOString(),
    material_name: null,
    note: null,
  };
  recent.mockResolvedValue([{ ...reading, branch_id: "office" }]);
  render(
    <>
      <ReadingHistory branchName="Nord" readings={[reading]} />
      <RecentReadings branches={[{ id: "office", name: "Nord" }]} />
    </>,
  );
  await waitFor(() => expect(screen.getAllByText("1.675,33375 kWh")).toHaveLength(2));
});

it.each(["1.000.000.000,00000001", "123456789,123456789", "0," + "0".repeat(324) + "1"])(
  "blocks a decimal that would silently change during transport (%s)",
  (value) => {
    expect(validateReadingAmount({ value, readingType: "strom" })).toBeTruthy();
    expect(
      validateReadingAmount({ value, readingType: "betriebsmittel", unit: "Liter" }),
    ).toBeTruthy();
  },
);
it.each([
  "00000000000000,0000",
  ",000125",
  "00123.400",
  "000123,400",
  "1.675,33000",
  "1.000.000.000,0",
])("accepts a lossless decimal with redundant zeroes (%s)", (value) =>
  expect(validateReadingAmount({ value, readingType: "wasser" })).toBeNull(),
);
