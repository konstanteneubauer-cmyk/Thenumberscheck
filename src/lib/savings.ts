export type Meter = "strom" | "wasser";
const dayMs = 86_400_000;
const dateFormat = new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Berlin" });
export const meterUnit = { strom: "kWh", wasser: "m³" } as const;

export function savingsDay(date: Date) {
  return dateFormat.format(date);
}

export function savingsMonthWindow(month: string) {
  const firstDay = new Date(`${month}-01T00:00:00Z`);
  const nextMonth = new Date(firstDay);
  nextMonth.setUTCMonth(nextMonth.getUTCMonth() + 1);
  // Query a UTC buffer; the exact boundaries are matched by Berlin calendar date.
  return {
    from: firstDay.toISOString().slice(0, 10),
    to: nextMonth.toISOString().slice(0, 10),
    queryFrom: new Date(+firstDay - dayMs).toISOString(),
    queryUntil: new Date(+nextMonth + dayMs).toISOString(),
  };
}
