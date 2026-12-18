import { describe, expect, it, vi } from "vitest";
import {
  calculateRate,
  lineCost,
  parseNumber,
  summarize,
  type Estimate,
  type JobData,
  type RateConfig,
} from "@/lib/jobs";
import { fetchJobs } from "@/hooks/use-jobs";

vi.mock("@/integrations/supabase/client", () => ({ supabase: {} }));

const example: RateConfig = {
  mode: "gross",
  monthly: 3500,
  surcharge: 25,
  weekly: 40,
  daysPerWeek: 5,
  vacation: 30,
  holidays: 10,
  sick: 15,
  otherHours: 100,
};
describe("Kosten je Einsatzstunde", () => {
  it("uses the same cent rate from gross and from actual employer costs", () => {
    const expected = { monthly: 4375, annual: 52500, productiveHours: 1540, rate: 34.09 };
    expect(calculateRate(example)).toEqual(expected);
    expect(calculateRate({ ...example, mode: "total", monthly: 4375 })).toEqual(expected);
    expect(calculateRate({ mode: "manual", manual: 38.5 })?.rate).toBe(38.5);
  });
  it("also supports a three-day week and deducts paid absences once", () => {
    const out = calculateRate({
      ...example,
      mode: "total",
      weekly: 21,
      daysPerWeek: 3,
      holidays: 5,
      sick: 5,
      vacation: 18,
      otherHours: 30,
    });
    expect(out?.productiveHours).toBe(866);
  });
  it("refuses incomplete or impossible estimates", () => {
    expect(calculateRate({ mode: "manual" })).toBeNull();
    expect(calculateRate({ ...example, daysPerWeek: 1 })).toBeNull();
    expect(calculateRate({ ...example, otherHours: 1640 })).toBeNull();
    expect(calculateRate({ ...example, vacation: -1 })).toBeNull();
    expect(calculateRate({ ...example, sick: 2.5 })).toBeNull();
    expect(calculateRate({ ...example, monthly: 0 })).toBeNull();
  });
  it("accepts German decimals and refuses ambiguous values", () => {
    expect(parseNumber("  32,90 ")).toBe(32.9);
    for (const text of ["", "1.000", "9,000", "1e3", "-1", "abc"])
      expect(parseNumber(text)).toBeNull();
  });
});

const hotel: Estimate = {
  revenue: 2500,
  labor: ["Anna", "Lena"].map((name) => ({ name, employeeId: name, hours: 8, rate: 40 })),
  expenses: [
    { kind: "material", name: "Reiniger", quantity: 2, price: 80 },
    { kind: "equipment", name: "Gerät", quantity: 1, price: 120 },
    { kind: "travel", name: "Auto", quantity: 1, price: 80 },
  ],
};
it("calculates contributions per person-hour and leaves the plan intact", () => {
  const plan = summarize(hotel);
  expect(plan).toMatchObject({
    hours: 16,
    personnel: 640,
    cost: 1000,
    contribution: 1500,
    perHour: 93.75,
  });
  const actual = summarize({ ...hotel, revenue: 940 });
  expect(actual).toMatchObject({ contribution: -60, perHour: -3.75 });
  expect(summarize(hotel)).toEqual(plan);
  expect(lineCost(1.5, 1.01)).toBe(1.52);
  expect(lineCost(0.1, 0.05)).toBe(0.01);
});

it("checks response ownership and verifies the calculated company rate", async () => {
  const data: JobData = {
    companyId: "x",
    rate: 34.09,
    config: example,
    configVersion: 1,
    employees: [],
    jobs: [],
  };
  const rpc = vi.fn(async () => ({ data, error: null }));
  await expect(fetchJobs("x", null, null, { rpc })).resolves.toEqual(data);
  await expect(fetchJobs("other", null, null, { rpc })).rejects.toThrow("Unternehmen");
  await expect(
    fetchJobs("x", null, null, { rpc: async () => ({ data: { ...data, rate: 30 }, error: null }) }),
  ).rejects.toThrow();
  await expect(
    fetchJobs("x", null, null, {
      rpc: async () => ({ data: null, error: { code: "42501", message: "denied" } }),
    }),
  ).rejects.toThrow("Unternehmensleitung");
});
