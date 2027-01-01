import type { SiteUsage } from "./cleaning-sites";
export type RateConfig = {
  mode: "manual" | "gross" | "total";
  manual?: number;
  monthly?: number;
  surcharge?: number;
  weekly?: number;
  weekMask?: number;
  hourlyGross?: number;
  // Earlier snapshots used manually entered absence totals.
  daysPerWeek?: number;
  holidays?: number;
  vacation?: number;
  sick?: number;
  otherHours?: number;
};
export type Employee = {
  pay?: (RateConfig & { mode: "gross" }) | { mode: "flat"; amount: number } | null;
  id: string;
  name: string;
  role: string;
  readerId: string | null;
  rate: number | null;
  archived: boolean;
  version: number;
};
export type Labor = {
  flat?: boolean;
  employeeId: string;
  name: string;
  hours: number;
  rate: number;
};
export type Expense = {
  kind: "material" | "equipment" | "travel" | "other";
  name: string;
  quantity: number;
  price: number;
};
export type Estimate = { revenue: number; labor: Labor[]; expenses: Expense[] };
export type SeriesRule = {
  /** Fixed calendar days, or [0] for the last calendar day. */
  monthDays?: number[] | null;
  /** Original single-day schedules. */
  monthDay?: number | null;
  start: string;
  end: string | null;
  weekMask: number;
  skipHolidays?: boolean;
  region?: string | null;
  revenueMode?: "once" | "monthly" | "visit";
};
export const stateNames: Record<string, string> = {
  BW: "Baden-Württemberg",
  BY: "Bayern",
  BE: "Berlin",
  BB: "Brandenburg",
  HB: "Bremen",
  HH: "Hamburg",
  HE: "Hessen",
  MV: "Mecklenburg-Vorpommern",
  NI: "Niedersachsen",
  NW: "Nordrhein-Westfalen",
  RP: "Rheinland-Pfalz",
  SL: "Saarland",
  SN: "Sachsen",
  ST: "Sachsen-Anhalt",
  SH: "Schleswig-Holstein",
  TH: "Thüringen",
};
export type JobSeries = SeriesRule & {
  id: string;
  orderId?: string;
  version: number;
  amount?: number;
};
export const weekdays = [
  "Montag",
  "Dienstag",
  "Mittwoch",
  "Donnerstag",
  "Freitag",
  "Samstag",
  "Sonntag",
];

type MonthlyRule = Pick<SeriesRule, "monthDays" | "monthDay">;
export function selectedMonthDays(rule?: MonthlyRule) {
  return rule?.monthDays ?? (rule?.monthDay != null ? [rule.monthDay] : null);
}

// A single calendar rule drives both the first appointment and the monthly preview.
function* seriesDates(
  rule: SeriesRule,
  from: string,
  through: string | null,
  holidays: readonly string[],
): Generator<string> {
  const { start, end, weekMask } = rule;
  const days = selectedMonthDays(rule);
  if (
    !/^\d{4}-\d{2}-\d{2}$/.test(start) ||
    !Number.isInteger(weekMask) ||
    weekMask < 1 ||
    weekMask > 127 ||
    (days && (!days.length || days.some((d) => !Number.isInteger(d) || d < 0 || d > 31)))
  )
    return;
  const day = new Date(start + "T12:00:00Z");
  if (!Number.isFinite(day.getTime()) || day.toISOString().slice(0, 10) !== start) return;
  if (from > start) day.setTime(Date.parse(from + "T12:00:00Z"));
  const excluded = new Set(holidays);
  while (day.getUTCFullYear() <= 9999) {
    const date = day.toISOString().slice(0, 10);
    if ((end && date > end) || (through && date > through)) return;
    const weekday = (day.getUTCDay() + 6) % 7;
    const dayOfMonth = day.getUTCDate();
    day.setUTCDate(dayOfMonth + 1);
    const matches =
      days == null
        ? !!(weekMask & (1 << weekday))
        : days.includes(dayOfMonth) || (days.includes(0) && day.getUTCDate() === 1);
    if (matches && !excluded.has(date)) yield date;
  }
}

export function firstSeriesDay(rule: SeriesRule, holidays: readonly string[] = []): string | null {
  for (const date of seriesDates(rule, rule.start, rule.end, holidays)) return date;
  return null;
}

export function seriesMonthVisits(rule: SeriesRule, month: string, holidays: readonly string[]) {
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) return 0;
  return Array.from(seriesDates(rule, month + "-01", month + "-31", holidays)).length;
}
export function seriesDays(rule: Pick<SeriesRule, "weekMask" | "monthDays" | "monthDay">) {
  const mask = rule.weekMask;
  const days = selectedMonthDays(rule);
  if (days?.[0] === 0) return "Monatlich am letzten Kalendertag";
  if (days) {
    const labels = days.filter(Number.isInteger).map((d) => d + ".");
    return labels.length
      ? "Monatlich am " + new Intl.ListFormat("de-DE").format(labels)
      : "Monatlich";
  }
  return mask === 127 ? "Jeden Tag" : weekdays.filter((_, i) => mask & (1 << i)).join(", ");
}
export type Job = {
  series?: JobSeries;
  id: string;
  date: string;
  site: string;
  task: string;
  plan: Estimate;
  actual: Estimate | null;
  version: number;
};
export function coveredBySeries(job: Job | null) {
  const series = job?.series;
  return (
    !!series &&
    (series.revenueMode === "monthly" || series.revenueMode === "once") &&
    (series.amount ?? 0) > 0 &&
    job?.plan.revenue === 0
  );
}
export type PayrollCalendar = {
  holidays?: Record<string, string[]>;
  year: number;
  paid: number[];
  national: number[];
  sites: ({ id: string; name: string; city: string; region: string; days: number[] } & SiteUsage)[];
};
export type WorkHourWarning = {
  employeeId: string;
  name: string;
  date: string;
  hours: number;
  otherHours: number;
  total: number;
};
export type OrderSchedule = SeriesRule & {
  id: string;
  orderId: string;
  version: number;
  site: string;
  task: string;
  plan: Estimate;
};
export type JobData = {
  orderSchedules?: OrderSchedule[];
  changedOrderId?: string;
  workHourWarnings?: WorkHourWarning[];
  calendar?: PayrollCalendar;
  companyId: string;
  config: RateConfig | null;
  configVersion: number;
  rate: number | null;
  employees: Employee[];
  jobs: Job[];
};
export type JobAction =
  | { kind: "employee"; employee: Employee }
  | { kind: "plan"; job: Job }
  | { kind: "actual"; job: Job }
  | { kind: "series"; job: Job; rule: SeriesRule }
  | { kind: "reviseOrder"; id: string; version: number; from: string; job: Job; rule: SeriesRule }
  | { kind: "stopOrder"; id: string; version: number; from: string }
  | { kind: "endSeries"; id: string; from: string; version: number }
  | { kind: "cancel"; id: string; version: number; series?: JobSeries; date?: string };
export const expenseLabels = {
  material: "Material",
  equipment: "Geräte",
  travel: "Fahrzeug",
  other: "Sonstiges",
};

const euro = new Intl.NumberFormat("de-DE", {
  style: "currency",
  currency: "EUR",
  minimumFractionDigits: 2,
});
export const money = (amount: number) => euro.format(amount);
export const hoursLabel = (hours: number) =>
  hours.toLocaleString("de-DE", { maximumFractionDigits: 2 }) + " h";
export function parseNumber(text: string): number | null {
  const clean = text.trim();
  if (!/^\d+(?:[,.]\d{1,2})?$/.test(clean)) return null;
  const amount = Number(clean.replace(",", "."));
  return Number.isFinite(amount) ? amount : null;
}

function hundredths(value: number) {
  return Math.round(value * 100);
}
export function lineCost(quantity: number, price: number) {
  return Math.round((hundredths(quantity) * hundredths(price)) / 100) / 100;
}

function valid(
  value: number | undefined,
  min: number,
  max: number,
  integer = false,
): value is number {
  return (
    value !== undefined &&
    value >= min &&
    value <= max &&
    (integer ? Number.isInteger(value) : hundredths(value) / 100 === value)
  );
}

export function selectedCalendarSites(calendar: PayrollCalendar, site: string) {
  const value = site.trim().toLowerCase();
  const match = calendar.sites.filter((s) =>
    [s.name, s.name + " · " + s.city].some((n) => n.trim().toLowerCase() === value),
  );
  return match.length === 1 ? match : calendar.sites;
}

export function calendarRateDetails(c: RateConfig, calendar: PayrollCalendar, site = "") {
  const { weekMask, weekly, vacation } = c;
  const surcharge = c.mode === "gross" ? c.surcharge : 0;
  if (
    !valid(weekMask, 1, 127, true) ||
    !valid(vacation, 0, 366, true) ||
    !valid(surcharge, 0, 1000)
  )
    return null;
  const weekdays = [0, 1, 2, 3, 4, 5, 6].filter((d) => weekMask & (1 << d));
  if (!valid(weekly, 0.01, weekdays.length * 24)) return null;
  const sites = selectedCalendarSites(calendar, site);
  const schedules = sites.length ? sites.map((s) => s.days) : [calendar.national];
  const sumDays = (days: number[]) => weekdays.reduce((sum, d) => sum + days[d]!, 0);
  const availableDays = schedules.reduce((sum, days) => sum + sumDays(days), 0);
  const denominator = weekdays.length * schedules.length;
  const billable = Math.round(
    (hundredths(weekly) * (availableDays - vacation * schedules.length)) / denominator,
  );
  if (!Number.isSafeInteger(billable) || billable <= 0) return null;
  const base = c.hourlyGross ?? c.monthly;
  if (!valid(base, 0.01, 1_000_000)) return null;
  // Integer half-up rounding, including fractional monthly equivalents for hourly pay.
  let numerator = BigInt(hundredths(base)) * BigInt(10000 + hundredths(surcharge));
  let divisor = 10000n;
  const paidDays = sumDays(calendar.paid);
  if (c.hourlyGross !== undefined) {
    numerator *= BigInt(paidDays) * BigInt(hundredths(weekly));
    divisor *= BigInt(weekdays.length * 1200);
  }
  const monthlyCents = Number((2n * numerator + divisor) / (2n * divisor));
  const rate = Math.round((monthlyCents * 1200) / billable) / 100;
  if (!valid(rate, 0.01, 1_000_000)) return null;
  return {
    costs: {
      rate,
      monthly: monthlyCents / 100,
      annual: (monthlyCents * 12) / 100,
      productiveHours: billable / 100,
    },
    workdays: availableDays / schedules.length,
    hoursPerDay: weekly / weekdays.length,
    paidHours: (paidDays * weekly) / weekdays.length,
  };
}

// Keep the cent rounding steps in sync with tnc_private.job_hourly_rate.
export function calculateRate(c: RateConfig, calendar?: PayrollCalendar, site = "") {
  if (c.mode === "manual") {
    return valid(c.manual, 0.01, 1_000_000)
      ? { rate: c.manual, monthly: 0, annual: 0, productiveHours: 0 }
      : null;
  }
  if (c.weekMask !== undefined)
    return calendar ? (calendarRateDetails(c, calendar, site)?.costs ?? null) : null;
  const { monthly: base, weekly, daysPerWeek: days, vacation, holidays, sick, otherHours } = c;
  const surcharge = c.mode === "gross" ? c.surcharge : 0;
  if (
    !valid(base, 0.01, 1_000_000) ||
    !valid(surcharge, 0, 1000) ||
    !valid(days, 1, 7, true) ||
    !valid(weekly, 0.01, days * 24) ||
    !valid(vacation, 0, 366, true) ||
    !valid(holidays, 0, 366, true) ||
    !valid(sick, 0, 366, true) ||
    !valid(otherHours, 0, 8736)
  )
    return null;
  const workdays = 52 * days - vacation - holidays - sick;
  const billable = Math.round((hundredths(weekly) * workdays) / days) - hundredths(otherHours);
  if (billable <= 0) return null;
  const monthlyCents = Math.round((hundredths(base) * (10000 + hundredths(surcharge))) / 10000);
  const rate = Math.round((monthlyCents * 1200) / billable) / 100;
  if (!valid(rate, 0.01, 1_000_000)) return null;
  return {
    rate,
    monthly: monthlyCents / 100,
    annual: (monthlyCents * 12) / 100,
    productiveHours: billable / 100,
  };
}

export function laborCost(labor: Labor) {
  return labor.flat ? labor.rate : lineCost(labor.hours, labor.rate);
}

// Revenue covers the reporting period; repeat each rounded per-visit cost.
export function summarize(e: Estimate, visits = 1) {
  const hours = visits * e.labor.reduce((sum, worker) => sum + hundredths(worker.hours), 0);
  const personnel = visits * e.labor.reduce((sum, w) => sum + hundredths(laborCost(w)), 0);
  const amounts = { material: 0, equipment: 0, travel: 0, other: 0 };
  for (const item of e.expenses)
    amounts[item.kind] += visits * hundredths(lineCost(item.quantity, item.price));
  const cost = personnel + amounts.material + amounts.equipment + amounts.travel + amounts.other;
  const contribution = hundredths(e.revenue) - cost;
  return {
    hours: hours / 100,
    personnel: personnel / 100,
    material: amounts.material / 100,
    equipment: amounts.equipment / 100,
    travel: amounts.travel / 100,
    other: amounts.other / 100,
    cost: cost / 100,
    contribution: contribution / 100,
    perHour: hours
      ? (Math.sign(contribution) * Math.round((Math.abs(contribution) * 100) / hours)) / 100
      : 0,
  };
}

export function displayDay(day: string) {
  return day.split("-").reverse().join(".");
}
