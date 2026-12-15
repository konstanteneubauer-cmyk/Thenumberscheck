import { latestReceived, nextReadingId } from "./live-reading";
import {
  currentHistoryMonth,
  historyMonthsKept,
  historyStartIso,
  inHistoryWindow,
} from "./history-window";
import { z } from "zod";
import { notifyReadingChange } from "./reading-changes";
import { supabase } from "@/integrations/supabase/client";
import { invokeTeamAction } from "@/lib/team-access";

export const readingSchema = z.object({
  id: z.string().uuid(),
  reading_type: z.enum(["strom", "wasser", "betriebsmittel"]),
  value: z.union([z.number(), z.string()]),
  unit: z.string(),
  recorded_at: z.string(),
  note: z.string().nullable(),
  material_name: z.string().nullable(),
});

const workspaceSchema = z.object({
  company: z.object({ id: z.string().uuid(), name: z.string() }),
  branch: z.object({ id: z.string().uuid(), name: z.string(), city: z.string().nullable() }),
  alias: z.string().nullable(),
  must_change_password: z.boolean(),
  materials: z.array(z.object({ id: z.string().uuid(), name: z.string(), unit: z.string() })),
  readings: z.array(readingSchema),
});

export type ReaderWorkspace = z.infer<typeof workspaceSchema>;
export type ReadingType = "strom" | "wasser" | "betriebsmittel";

export type ReadingInput = {
  previousId?: string | null;
  branchId: string;
  readingType: ReadingType;
  materialId: string | null;
  value: string;
  unit: string;
  recordedAt: string;
  note: string;
};

// Prefer the grouping shown in the German history. A lone dot is still a
// decimal separator when grouping is impossible, e.g. 0.125 or 1234.567.
const groupedReading = /^[1-9]\d{0,2}(?:\.\d{3})+(?:,\d+)?$/;
export function parseReadingValue(input: string): number {
  const raw = input.trim();
  if (groupedReading.test(raw)) return Number(raw.replaceAll(".", "").replace(",", "."));
  if (!/^(?:\d+|\d*[,.]\d+)$/.test(raw)) return Number.NaN;
  return Number(raw.replace(",", "."));
}

export function readingValueHint(input: string, unit: string): string {
  const raw = input.trim();
  if (!groupedReading.test(raw) || raw.includes(",") || raw.indexOf(".") !== raw.lastIndexOf(".")) {
    return "";
  }
  return `Der Punkt trennt Tausender. Gespeichert werden ${parseReadingValue(raw)} ${unit}. Für Nachkommastellen bitte ein Komma verwenden.`;
}

export function validateReading(
  input: Pick<ReadingInput, "value" | "recordedAt" | "readingType" | "materialId" | "note">,
): string | null {
  const value = parseReadingValue(input.value);
  if (!Number.isFinite(value) || value < 0 || value > 1_000_000_000) {
    return "Bitte einen gültigen Zählerstand zwischen 0 und 1.000.000.000 eingeben.";
  }
  if (!input.recordedAt || !Number.isFinite(new Date(input.recordedAt).getTime())) {
    return "Bitte Datum und Uhrzeit der Ablesung angeben.";
  }
  if (new Date(input.recordedAt).getTime() > Date.now() + 5 * 60_000) {
    return "Der Ablesezeitpunkt darf nicht in der Zukunft liegen.";
  }
  if (!inHistoryWindow(input.recordedAt, currentHistoryMonth())) {
    return `Ablesungen sind nur für die letzten ${historyMonthsKept} Kalendermonate möglich.`;
  }
  if (input.readingType === "betriebsmittel" && !input.materialId) {
    return "Bitte ein Betriebsmittel auswählen.";
  }
  if (input.note.length > 2000) return "Die Notiz darf höchstens 2.000 Zeichen enthalten.";
  return null;
}

export function validateReaderPassword(password: string, confirmation: string): string | null {
  if (password.length < 12) return "Bitte mindestens 12 Zeichen verwenden.";
  if (!/[a-z]/.test(password) || !/[A-Z]/.test(password) || !/[0-9]/.test(password)) {
    return "Bitte Groß- und Kleinbuchstaben sowie mindestens eine Ziffer verwenden.";
  }
  if (password !== confirmation) return "Die Passwörter stimmen nicht überein.";
  return null;
}

// Only temporary transport errors allow an in-memory draft to survive until revalidation.
export class ReaderRefreshError extends Error {}

export async function loadReaderWorkspace(): Promise<ReaderWorkspace> {
  const { data, error, status } = await supabase.rpc("tnc_reader_workspace");
  if (error) {
    const message = error.message.toLowerCase();
    if (message.includes("revoked") || message.includes("forbidden")) {
      throw new Error(
        "Ihr Standortzugriff ist nicht aktiv. Bitte wenden Sie sich an Ihre Unternehmensleitung.",
      );
    }
    if (message.includes("ambiguous")) {
      throw new Error(
        "Ihre Standortzuordnung ist nicht eindeutig. Bitte wenden Sie sich an Ihre Unternehmensleitung.",
      );
    }
    if (status === 0 || status === 408 || status === 429 || status >= 500) {
      throw new ReaderRefreshError(
        "Ihre Standortdaten konnten vorübergehend nicht geladen werden.",
      );
    }
    throw new Error("Ihre Standortdaten konnten nicht geladen werden.");
  }
  const parsed = workspaceSchema.safeParse(data);
  if (!parsed.success) throw new Error("Ihre Standortdaten konnten nicht eindeutig gelesen werden.");
  return parsed.data;
}

export async function ensureReaderPasswordChangeSession(): Promise<void> {
  await invokeTeamAction({ action: "prepare-password-change" });
}

export async function completeReaderPasswordChange(): Promise<void> {
  await invokeTeamAction({ action: "complete-password-change" });
}

export async function saveReaderReading(input: ReadingInput): Promise<void> {
  const validation = validateReading(input);
  if (validation) throw new Error(validation);
  const value = parseReadingValue(input.value);
  let id: string | undefined;
  if (input.previousId !== undefined) {
    const latest = await latestReceived([input.branchId], input.readingType, input.materialId);
    if ((latest?.id ?? null) !== input.previousId) throw new Error("Neue Ablesung vorhanden. Bitte den aktuellen Stand prüfen.");
    id = await nextReadingId(input.branchId, input.readingType, input.materialId, input.previousId);
  }
  const { error } = await supabase.from("readings").insert({
    ...(id && { id }),
    branch_id: input.branchId,
    material_id: input.readingType === "betriebsmittel" ? input.materialId : null,
    reading_type: input.readingType,
    value,
    unit: input.unit,
    recorded_at: new Date(input.recordedAt).toISOString(),
    note: input.note.trim() || null,
  });
  if (error?.code === "23505") throw new Error("Eine Ablesung wurde bereits gespeichert. Bitte den aktuellen Stand prüfen.");
  if (error)
    throw new Error(
      "Die Ablesung konnte nicht gespeichert werden. Ihr Zugriff oder die Eingabe wurde serverseitig abgelehnt.",
    );
  notifyReadingChange();
}

export function localDateTimeValue(date = new Date()): string {
  const local = new Date(date.getTime() - date.getTimezoneOffset() * 60_000);
  return local.toISOString().slice(0, 16);
}

export function earliestReadingTime(current: string): string {
  // datetime-local uses the device's time zone, the cutoff is midnight in Berlin.
  return localDateTimeValue(new Date(historyStartIso(current)));
}
