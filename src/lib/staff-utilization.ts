import { calendarRateDetails, type Employee, type JobData, type PayrollCalendar } from "./jobs";

export type CapacityValue = {
  employeeId: string;
  hours: number | null;
  fixedCost: number | null;
  from: string;
  version: string;
};
export type CapacityData = {
  companyId: string;
  month: string;
  nationalHolidays: string[];
  values: CapacityValue[];
};
const round = (n: number) => Math.round(n * 100) / 100;

function payrollCapacity(
  person: Employee,
  calendar: PayrollCalendar | undefined,
  month: string,
  national: string[],
) {
  const pay = person.pay;
  if (!calendar || calendar.year !== Number(month.slice(0, 4)) || pay?.mode !== "gross")
    return null;
  const details = calendarRateDetails(pay, calendar);
  if (!details) return null;
  const schedules = calendar.sites.length ? calendar.sites.map((s) => s.region) : ["DE"];
  const workdays = new Set<string>();
  const first = new Date(month + "-01T12:00:00Z");
  const calendarMonth = first.getUTCMonth();
  for (
    const date = new Date(first);
    date.getUTCMonth() === calendarMonth;
    date.setUTCDate(date.getUTCDate() + 1)
  ) {
    if ((pay.weekMask! & (1 << ((date.getUTCDay() + 6) % 7))) !== 0)
      workdays.add(date.toISOString().slice(0, 10));
  }
  let available = 0;
  for (const region of schedules) {
    const holidays = region === "DE" ? national : calendar.holidays?.[region];
    if (!holidays) return null;
    available += workdays.size - new Set(holidays.filter((day) => workdays.has(day))).size;
  }
  // Distribute the annual vacation allowance over the actual working months.
  return round(
    (available / schedules.length) * details.hoursPerDay * (1 - pay.vacation! / details.workdays),
  );
}

export function staffUtilization(
  jobs: JobData,
  capacity: CapacityData,
  useCurrentContracts = true,
) {
  const planned = new Map<string, number>();
  for (const job of jobs.jobs) {
    if (job.date.slice(0, 7) !== capacity.month) continue;
    for (const line of job.plan.labor) {
      planned.set(
        line.employeeId,
        (planned.get(line.employeeId) ?? 0) + Math.round(100 * line.hours),
      );
    }
  }
  const values = new Map(capacity.values.map((v) => [v.employeeId, v]));
  return jobs.employees
    .filter((p) => planned.has(p.id) || (useCurrentContracts ? !p.archived : values.has(p.id)))
    .map((person) => {
      const value = values.get(person.id);
      // Archived people with remaining plans are visible, but their former contract
      // must not be presented as spare capacity available for new appointments.
      const autoHours = useCurrentContracts
        ? payrollCapacity(person, jobs.calendar, capacity.month, capacity.nationalHolidays)
        : null;
      const pay = person.pay;
      const autoCost =
        useCurrentContracts &&
        pay?.mode === "gross" &&
        pay.monthly != null &&
        pay.hourlyGross == null &&
        pay.surcharge != null
          ? round(pay.monthly * (1 + pay.surcharge / 100))
          : null;
      const hours = person.archived && useCurrentContracts ? null : (value?.hours ?? autoHours);
      const fixedCost =
        person.archived && useCurrentContracts ? null : (value?.fixedCost ?? autoCost);
      const booked = (planned.get(person.id) ?? 0) / 100;
      const difference = hours === null ? null : round(booked - hours);
      const percent = hours === null || hours === 0 ? null : (100 * booked) / hours;
      const idleCost =
        fixedCost === null || hours === null
          ? null
          : booked === 0
            ? fixedCost
            : hours === 0
              ? null
              : round(fixedCost * Math.max(0, 1 - booked / hours));
      return {
        person,
        value,
        autoHours,
        autoCost,
        hours,
        fixedCost,
        booked,
        difference,
        percent,
        idleCost,
      };
    });
}
export type UtilizationRow = ReturnType<typeof staffUtilization>[number];

export function capacitySummary(rows: UtilizationRow[]) {
  const free = rows
    .filter((r) => r.difference !== null && r.difference < 0)
    .sort(
      (a, b) =>
        (a.person.rate ?? Infinity) - (b.person.rate ?? Infinity) || a.difference! - b.difference!,
    );
  const overloaded = rows
    .filter((r) => r.difference !== null && r.difference > 0)
    .sort((a, b) => b.difference! - a.difference!);
  return {
    free,
    overloaded,
    freeHours: round(free.reduce((sum, r) => sum - r.difference!, 0)),
    excess: round(overloaded.reduce((sum, r) => sum + r.difference!, 0)),
    missing: rows.filter((r) => r.hours === null && !r.person.archived).length,
  };
}
