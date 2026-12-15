import { savingsDay } from "./savings";

// Rolling calendar months, including the current (possibly partial) month.
// Keep in sync with the Berlin cutoff of the tnc-history-14-months job.
export const historyMonthsKept = 14;

export function currentHistoryMonth() {
  return savingsDay(new Date()).slice(0, 7);
}

export function firstHistoryMonth(current: string) {
  const start = new Date(current + "-01T00:00:00Z");
  start.setUTCMonth(start.getUTCMonth() - (historyMonthsKept - 1));
  return start.toISOString().slice(0, 7);
}

const berlinHour = new Intl.DateTimeFormat("en-GB", {
  timeZone: "Europe/Berlin",
  hour: "2-digit",
  hourCycle: "h23",
});

export function historyStartIso(current: string) {
  const start = new Date(firstHistoryMonth(current) + "-01T00:00:00Z");
  // At UTC midnight Berlin is one or two hours ahead, depending on the cutoff date.
  start.setUTCHours(-Number(berlinHour.format(start)));
  return start.toISOString();
}

export function inHistoryWindow(recordedAt: string, current: string) {
  const time = new Date(recordedAt);
  if (!Number.isFinite(+time)) return false;
  const month = savingsDay(time).slice(0, 7);
  return month >= firstHistoryMonth(current) && month <= current;
}
