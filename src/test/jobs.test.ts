import { describe, expect, it, vi } from "vitest";
import {
  calculateRate,
  seriesMonthVisits,
  firstSeriesDay,
  seriesDays,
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
  ).rejects.toThrow("Keine Berechtigung");
});

describe("Standortkalender", () => {
  const calendar = {
    year: 2027,
    paid: [52, 52, 52, 52, 53, 52, 52],
    national: [50, 52, 52, 51, 51, 50, 50],
    sites: [
      { id: "1", name: "Praxis", city: "Thale", region: "ST", days: [50, 52, 51, 51, 51, 50, 50] },
      {
        id: "2",
        name: "Praxis",
        city: "Stuttgart",
        region: "BW",
        days: [49, 52, 51, 50, 51, 51, 51],
      },
    ],
  };
  const config: RateConfig = {
    mode: "gross",
    monthly: 3000,
    surcharge: 25,
    weekly: 40,
    weekMask: 31,
    vacation: 30,
  };
  it("uses the chosen work location and the company mean for undetermined addresses", () => {
    expect(calculateRate(config, calendar, "Praxis · Thale")).toEqual({
      monthly: 3750,
      annual: 45000,
      productiveHours: 1800,
      rate: 25,
    });
    expect(calculateRate(config, calendar, "Praxis · Stuttgart")?.productiveHours).toBe(1784);
    expect(calculateRate(config, calendar, "Andere Adresse")?.productiveHours).toBe(1792);
    expect(calculateRate(config, calendar, "Praxis")?.productiveHours).toBe(1792);
  });
  it("supports hourly wages and counts only scheduled days", () => {
    const { monthly, ...base } = config;
    expect(monthly).toBe(3000);
    expect(calculateRate({ ...base, hourlyGross: 15 }, calendar, "Praxis · Thale")).toEqual({
      rate: 21.75,
      monthly: 3262.5,
      annual: 39150,
      productiveHours: 1800,
    });
    expect(
      calculateRate({ ...config, weekly: 8, weekMask: 16, vacation: 6 }, calendar, "Praxis · Thale")
        ?.productiveHours,
    ).toBe(360);
    expect(calculateRate({ ...config, weekMask: 0 }, calendar)).toBeNull();
    expect(calculateRate(config)).toBeNull();
  });
});

it("counts flat fees once per person and keeps recorded hours for productivity", () => {
  const estimate: Estimate = {
    revenue: 200,
    labor: [
      { employeeId: "A", name: "Anna", hours: 2, rate: 24 },
      { employeeId: "B", name: "Mia", hours: 4, rate: 60, flat: true },
    ],
    expenses: [],
  };
  expect(summarize(estimate)).toMatchObject({ hours: 6, personnel: 108, contribution: 92 });
  estimate.labor[1]!.hours = 2;
  expect(summarize(estimate)).toMatchObject({ hours: 4, personnel: 108, contribution: 92 });
});

it("counts visits inside contract boundaries, including leap day and partial months", () => {
  const rule = { start: "2028-02-26", end: "2028-03-02", weekMask: 127 };
  expect(seriesMonthVisits(rule, "2028-02", [])).toBe(4);
  expect(seriesMonthVisits(rule, "2028-03", [])).toBe(2);
  expect(seriesMonthVisits(rule, "2028-04", [])).toBe(0);
  expect(seriesMonthVisits({ ...rule, weekMask: 1 }, "2028-03", [])).toBe(0);
});
it("sums rounded labor and expense lines for every visit and credits the period revenue once", () => {
  const estimate: Estimate = {
    revenue: 2000,
    labor: [
      { employeeId: "1", name: "Agnes", hours: 2, rate: 21.67 },
      { employeeId: "2", name: "Mia", hours: 0.25, rate: 15.1 },
    ],
    expenses: [
      { name: "Reiniger", kind: "material", quantity: 1.5, price: 1.01 },
      { name: "Fahrt", kind: "travel", quantity: 1, price: 5 },
    ],
  };
  expect(summarize(estimate, 11)).toMatchObject({
    hours: 24.75,
    personnel: 518.32,
    material: 16.72,
    travel: 55,
    cost: 590.04,
    contribution: 1409.96,
  });
});

describe("monthly appointment dates", () => {
  const rule = { start: "2027-01-21", end: null, weekMask: 127, monthDay: 20 };
  it("uses the chosen calendar day from the effective date with inclusive bounds", () => {
    expect(firstSeriesDay(rule)).toBe("2027-02-20");
    expect(firstSeriesDay({ ...rule, end: "2027-02-19" })).toBeNull();
    expect(seriesMonthVisits({ ...rule, end: "2027-02-20" }, "2027-02", [])).toBe(1);
    expect(seriesDays(rule)).toBe("Monatlich am 20.");
    expect(firstSeriesDay({ ...rule, monthDay: 32 })).toBeNull();
    expect(firstSeriesDay({ ...rule, monthDay: 1, start: "2027-05-01" }, ["2027-05-01"])).toBe(
      "2027-06-01",
    );
  });
  it("distinguishes a missing fixed day from the last day, including leap years", () => {
    expect(seriesMonthVisits({ ...rule, monthDay: 31 }, "2027-02", [])).toBe(0);
    expect(firstSeriesDay({ ...rule, start: "2027-02-01", monthDay: 31 })).toBe("2027-03-31");
    for (const date of ["2027-02-28", "2028-02-29", "2027-04-30", "2027-12-31"]) {
      expect(firstSeriesDay({ ...rule, start: date.slice(0, 7) + "-01", monthDay: 0 })).toBe(date);
    }
  });
});

it("plans each selected day once, skipping holidays, short months and dates outside the contract", () => {
  const rule = {
    start: "2027-01-02",
    end: "2027-03-15",
    weekMask: 127,
    monthDays: [1, 10, 15, 30],
  };
  expect(firstSeriesDay(rule)).toBe("2027-01-10");
  expect(seriesMonthVisits(rule, "2027-01", [])).toBe(3);
  expect(seriesMonthVisits(rule, "2027-02", [])).toBe(3);
  expect(seriesMonthVisits(rule, "2027-03", [])).toBe(3);
  expect(seriesMonthVisits({ ...rule, end: null }, "2027-03", [])).toBe(4);
  expect(
    seriesMonthVisits({ ...rule, monthDays: [1, 10, 10, 15, 30] }, "2027-02", ["2027-02-10"]),
  ).toBe(2);
  expect(seriesDays(rule)).toBe("Monatlich am 1., 10., 15. und 30.");
});
