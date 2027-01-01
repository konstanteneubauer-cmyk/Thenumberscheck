import { parseReadingValue, validateReadingAmount } from "./reading-value";
import { latestReceived } from "./live-reading";
import { readingInstant, readingTime, type Occurrence } from "./reading-time";
export { localDateTimeValue } from "./reading-time";
import { z } from "zod";
import {
  insertReading,
  meterResetRequired,
  occupiedTime,
  uncertainResponse,
} from "./reading-write";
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
  photo_path: z.string().nullish(),
});

const workspaceSchema = z.object({
  company: z.object({ id: z.string().uuid(), name: z.string() }),
  branch: z.object({
    id: z.string().uuid(),
    name: z.string(),
    city: z.string().nullable(),
    cleaningSite: z
      .object({ kind: z.enum(["customer", "warehouse"]), strom: z.boolean(), wasser: z.boolean() })
      .nullish(),
  }),
  alias: z.string().nullable(),
  display_name: z.string().nullish(),
  must_change_password: z.boolean(),
  materials: z.array(z.object({ id: z.string().uuid(), name: z.string(), unit: z.string() })),
  readings: z.array(readingSchema),
});

export type ReaderWorkspace = z.infer<typeof workspaceSchema>;
export type ReadingType = "strom" | "wasser" | "betriebsmittel";

export type ReadingInput = {
  occurrence?: Occurrence;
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
    occurrence?: Occurrence;
  },
): string | null {
  const amountError = validateReadingAmount(input);
  if (amountError) return amountError;
  const time = readingTime(input.recordedAt, input.occurrence);
  if (time.error) return time.error;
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

export function readingVersion(
  row: { id: string; value: string | number; unit: string; recorded_at: string } | null | undefined,
) {
  return row
    ? JSON.stringify([row.id, Number(row.value), row.unit, readingInstant(row.recorded_at)])
    : "";
}

export async function readingNeighbors(
  branchId: string,
  type: ReadingType,
  materialId: string | null,
  iso: string,
) {
  // The ordinary case is just one lookup. A backfill also needs the nearest
  // later row, which can differ from the last reading in the entire series.
  const newest = await latestReceived([branchId], type, materialId);
  if (!newest || readingInstant(newest.recorded_at) <= readingInstant(iso)) {
    return { previous: newest, next: null };
  }
  const [previous, next] = await Promise.all([
    latestReceived([branchId], type, materialId, { atOrBefore: iso }),
    latestReceived([branchId], type, materialId, { after: iso }),
  ]);
  return { previous, next };
}

type Neighbors = Awaited<ReturnType<typeof readingNeighbors>>;

export function observedReadings(rows?: Neighbors | null) {
  return {
    previousId: rows?.previous?.id ?? null,
    previousVersion: readingVersion(rows?.previous),
    nextVersion: readingVersion(rows?.next),
  };
}

export type ReadingBaseline = ReturnType<typeof observedReadings>;

export function readingChanged(observed: ReadingBaseline, current: ReadingBaseline) {
  return (
    observed.previousId !== current.previousId ||
    observed.previousVersion !== current.previousVersion ||
    observed.nextVersion !== current.nextVersion
  );
}

type MeterReading = { value: string | number };
export function fallingMeter(
  type: ReadingType,
  value: number,
  rows?: { previous: MeterReading | null; next: MeterReading | null } | null,
) {
  return (
    type !== "betriebsmittel" &&
    ((rows?.previous != null && value < Number(rows.previous.value)) ||
      (rows?.next != null && value > Number(rows.next.value)))
  );
}

export async function saveReaderReading(
  input: ReadingInput & ReadingBaseline & { confirmReset?: boolean; photo?: File | null },
): Promise<void> {
  const validation = validateReading(input);
  if (validation) throw new Error(validation);
  const value = parseReadingValue(input.value);
  const materialId = input.readingType === "betriebsmittel" ? input.materialId : null;
  const recordedAt = readingTime(input.recordedAt, input.occurrence).iso;
  const rows = await readingNeighbors(
    input.branchId,
    input.readingType,
    materialId,
    recordedAt,
  ).catch(() => {
    throw new Error("Der letzte Stand konnte nicht geprüft werden. Bitte erneut versuchen.");
  });
  if (rows.previous && readingInstant(rows.previous.recorded_at) === readingInstant(recordedAt)) {
    throw new Error(occupiedTime);
  }
  if (readingChanged(input, observedReadings(rows))) {
    throw new Error("Der Stand hat sich geändert. Bitte die angrenzenden Ablesungen prüfen.");
  }
  const reset = fallingMeter(input.readingType, value, rows);
  if (reset && !input.confirmReset) throw new Error(meterResetRequired);
  await insertReading(
    {
      // The server serializes each series. A backfill may share the same
      // predecessor with an existing row and must have its own independent ID.
      id: crypto.randomUUID(),
      branch_id: input.branchId,
      material_id: materialId,
      reading_type: input.readingType,
      value,
      unit: input.unit,
      recorded_at: recordedAt,
      note: input.note.trim() || null,
    },
    rows.previous,
    rows.next,
    reset,
    input.photo,
  );
}

export function earliestReadingTime(current: string): string {
  return current + "-01T00:00";
}
