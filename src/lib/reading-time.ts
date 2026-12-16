import { currentHistoryMonth } from "./history-window";

// The calendar, cutoff, entry and display all use Berlin, even on a travelling device.
const berlin = new Intl.DateTimeFormat("sv-SE", {
  timeZone: "Europe/Berlin",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
});

export function localDateTimeValue(date = new Date()): string {
  const parts = Object.fromEntries(
    berlin.formatToParts(date).map(({ type, value }) => [type, value]),
  );
  return `${parts["year"]}-${parts["month"]}-${parts["day"]}T${parts["hour"]}:${parts["minute"]}`;
}

// PostgreSQL retains microseconds. Date.parse normalizes offsets but drops
// the last three digits, which also matter when verifying a lost response.
export function readingInstant(iso: string) {
  const ms = Date.parse(iso);
  const fraction = (iso.match(/\.\d{3}(\d{1,3})/)?.[1] ?? "").padEnd(3, "0");
  // Dates accepted by the application are within 14 months of today.
  // Epoch microseconds for this range are exact safe integers.
  return ms * 1000 + Number(fraction);
}

// Keep the millisecond units used by Date and interval calculations. Within the
// supported dates even adjacent PostgreSQL microseconds remain distinct here.
export function readingMillis(iso: string) {
  return readingInstant(iso) / 1000;
}

export function sameReadingTime(a: string, b: string): boolean {
  return readingInstant(a) === readingInstant(b);
}

export type Occurrence = "" | "first" | "second";
export const monthClosed =
  "Monat abgeschlossen. Nur Einträge im laufenden Monat können geändert, gelöscht oder hinzugefügt werden.";
const invalid = "Bitte Datum und Uhrzeit der Ablesung angeben.";

// Round-trip both Berlin offsets. A skipped minute has no matches, a repeated
// one has two. Never let the device silently turn March 02:30 into 03:30.
function instants(wall: string): string[] {
  if (!/^\d{4}-\d\d-\d\dT\d\d:\d\d$/.test(wall)) return [];
  const utc = Date.parse(wall + ":00Z");
  if (!Number.isFinite(utc)) return [];
  return [2, 1]
    .map((h) => new Date(utc - h * 3600000))
    .filter((date) => localDateTimeValue(date) === wall)
    .map((date) => date.toISOString());
}

export function captureMinute(date = new Date()) {
  const recordedAt = localDateTimeValue(date);
  const matches = instants(recordedAt);
  const occurrence: Occurrence =
    matches.length === 2 ? (date.getTime() >= Date.parse(matches[1]!) ? "second" : "first") : "";
  return { recordedAt, occurrence };
}

// Ordinary dates keep their short display. Only a repeated local minute
// needs a qualifier to identify the right record in history or before deletion.
export function readingZoneSuffix(date: Date) {
  const { occurrence } = captureMinute(date);
  if (!occurrence) return "";
  return occurrence === "first" ? " (Sommerzeit)" : " (Winterzeit)";
}

export function readingTime(wall: string, occurrence: Occurrence = "") {
  const exact = /(?:Z|[+-]\d\d:\d\d)$/.test(wall) && Number.isFinite(Date.parse(wall));
  const options = exact ? [wall] : instants(wall);
  const repeated = options.length === 2;
  const iso = options[repeated && occurrence === "second" ? 1 : 0] ?? "";
  let error: string | null = null;
  if (!wall) error = invalid;
  else if (!iso)
    error = "Diese Ortszeit gibt es in Deutschland nicht. Bitte Datum und Zeitumstellung prüfen.";
  else if (readingMillis(iso) > Date.now())
    error = "Der Ablesezeitpunkt darf nicht in der Zukunft liegen.";
  else if (localDateTimeValue(new Date(iso)).slice(0, 7) !== currentHistoryMonth())
    error = monthClosed;
  else if (repeated && !occurrence)
    error = "Diese Uhrzeit gibt es zweimal. Bitte Sommer- oder Winterzeit wählen.";
  return { iso, repeated, error };
}

// Recheck at the write boundary. An open form or an async lookup may span midnight.
export function assertReadingWritable(iso: string) {
  const { error } = readingTime(iso);
  if (error) throw new Error(error);
}
