import { parseReadingValue, validateReadingAmount } from "./reading-value";
import { latestReceived, nextReadingId } from "./live-reading";
import {
  currentHistoryMonth,
  historyMonthsKept,
  historyStartIso,
  inHistoryWindow,
} from "./history-window";
import { z } from "zod";
import { insertReading, occupiedTime, uncertainResponse } from "./reading-write";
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

export { parseReadingValue, readingValueHint } from "./reading-value";

export function validateReading(
  input: Pick<ReadingInput, "value" | "recordedAt" | "readingType" | "materialId" | "note"> & {
    unit?: string;
  },
): string | null {
  const amountError = validateReadingAmount(input);
  if (amountError) return amountError;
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
    if (uncertainResponse(status)) {
      throw new ReaderRefreshError(
        "Ihre Standortdaten konnten vorübergehend nicht geladen werden.",
      );
    }
    throw new Error("Ihre Standortdaten konnten nicht geladen werden.");
  }
  const parsed = workspaceSchema.safeParse(data);
  if (!parsed.success)
    throw new Error("Ihre Standortdaten konnten nicht eindeutig gelesen werden.");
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
  const materialId = input.readingType === "betriebsmittel" ? input.materialId : null;
  const recordedAt = new Date(input.recordedAt).toISOString();
  let id: string;
  if (input.previousId !== undefined) {
    // Network failures before the insert are safe to retry immediately.
    const latest = await latestReceived([input.branchId], input.readingType, materialId).catch(
      () => {
        throw new Error("Der letzte Stand konnte nicht geprüft werden. Bitte erneut versuchen.");
      },
    );
    if (latest && Date.parse(latest.recorded_at) === Date.parse(recordedAt)) {
      throw new Error(occupiedTime);
    }
    if ((latest?.id ?? null) !== input.previousId) {
      throw new Error("Neue Ablesung vorhanden. Bitte den aktuellen Stand prüfen.");
    }
    id = await nextReadingId(input.branchId, input.readingType, materialId, input.previousId);
  } else {
    id = crypto.randomUUID();
  }
  await insertReading({
    id,
    branch_id: input.branchId,
    material_id: materialId,
    reading_type: input.readingType,
    value,
    unit: input.unit,
    recorded_at: recordedAt,
    note: input.note.trim() || null,
  });
}

export function localDateTimeValue(date = new Date()): string {
  const local = new Date(date.getTime() - date.getTimezoneOffset() * 60_000);
  return local.toISOString().slice(0, 16);
}

export function earliestReadingTime(current: string): string {
  // datetime-local uses the device's time zone, the cutoff is midnight in Berlin.
  return localDateTimeValue(new Date(historyStartIso(current)));
}
