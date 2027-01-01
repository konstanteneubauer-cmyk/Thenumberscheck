import { expect, it } from "vitest";
import { staffUtilization, capacitySummary, type CapacityData } from "@/lib/staff-utilization";
import type { JobData, Employee, Job } from "@/lib/jobs";
const staff = (id: string, rate: number): Employee => ({
  id,
  name: id,
  role: "Reinigung",
  rate,
  readerId: null,
  archived: false,
  version: 1,
});
const visit = (day: string, hours: number, id: string): Job => ({
  id: day + id,
  site: "Praxis",
  task: "Reinigung",
  date: day,
  version: 1,
  plan: { revenue: 0, expenses: [], labor: [{ employeeId: id, name: id, rate: 24, hours }] },
  actual: { revenue: 0, expenses: [], labor: [{ employeeId: id, name: id, rate: 24, hours: 1 }] },
});
const jobs: JobData = {
  companyId: "x",
  config: null,
  configVersion: 0,
  rate: null,
  employees: [staff("Agnes", 24), staff("Mia", 34), staff("Lea", 28)],
  jobs: [
    ...Array.from({ length: 10 }, (_, i) =>
      visit("2027-01-" + String(i + 1).padStart(2, "0"), 8, "Agnes"),
    ),
    ...Array.from({ length: 22 }, (_, i) =>
      visit("2027-01-" + String(i + 1).padStart(2, "0"), 8, "Mia"),
    ),
    visit("2027-02-01", 8, "Mia"),
  ],
};
const cap: CapacityData = {
  companyId: "x",
  month: "2027-01",
  nationalHolidays: ["2027-01-01"],
  values: ["Agnes", "Mia"].map((id) => ({
    employeeId: id,
    hours: 160,
    fixedCost: 3000,
    from: "2027-01",
    version: "1",
  })),
};
it("keeps spare and excess hours separate and applies fixed costs once per person", () => {
  const rows = staffUtilization(jobs, cap);
  expect(rows[0]).toMatchObject({ booked: 80, percent: 50, difference: -80, idleCost: 1500 });
  expect(rows[1]).toMatchObject({ booked: 176, percent: 110, difference: 16, idleCost: 0 });
  expect(rows[2]).toMatchObject({ booked: 0, percent: null, idleCost: null });
  expect(capacitySummary(rows)).toMatchObject({ freeHours: 80, excess: 16, missing: 1 });
});
it("distinguishes no availability, no assignments, an archived worker and missing salary", () => {
  const data = {
    ...jobs,
    employees: [staff("Lea", 25), { ...staff("Mia", 34), archived: true }, staff("Agnes", 24)],
  };
  const rows = staffUtilization(data, {
    ...cap,
    values: [
      { ...cap.values[0]!, employeeId: "Lea", hours: 0 },
      { ...cap.values[0]!, fixedCost: null },
    ],
  });
  expect(rows[0]).toMatchObject({ percent: null, difference: 0, idleCost: 3000 });
  expect(rows[1]).toMatchObject({ booked: 176, hours: null });
  expect(rows[2]).toMatchObject({ percent: 50, idleCost: null });
  expect(capacitySummary(rows).missing).toBe(0);
});
it("uses contractual weekdays, actual calendar holidays and proportional annual leave", () => {
  const worker = staff("Agnes", 25);
  worker.pay = {
    mode: "gross",
    monthly: 3000,
    weekly: 40,
    weekMask: 31,
    surcharge: 25,
    vacation: 24,
  };
  const weekdays = [50, 50, 48, 47, 45, 51, 50]; // 240 workdays before vacation
  const calendar = {
    year: 2027,
    paid: [52, 52, 52, 52, 53, 52, 52],
    national: weekdays,
    sites: [{ id: "s", name: "Praxis", city: "Thale", region: "ST", days: weekdays }],
    holidays: { ST: ["2027-01-01", "2027-01-06", "2027-01-09"] },
  };
  const data = { ...jobs, calendar, employees: [worker], jobs: [] };
  const row = staffUtilization(data, { ...cap, values: [] })[0]!;
  // January 2027: 21 Mon–Fri minus two regional workday holidays, vacation factor 0.9.
  expect(row).toMatchObject({ hours: 136.8, percent: 0, fixedCost: 3750, idleCost: 3750 });
  const { monthly, ...pay } = worker.pay;
  const hourly = { ...worker, pay: { ...pay, hourlyGross: 18 } };
  expect(
    staffUtilization({ ...data, employees: [hourly] }, { ...cap, values: [] })[0],
  ).toMatchObject({ fixedCost: null, hours: 136.8 });
});
