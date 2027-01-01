import { supabase } from "@/integrations/supabase/client";
import type { Tables } from "@/integrations/supabase/types";
import { assertReadingWritable, monthClosed, sameReadingTime } from "./reading-time";
import { notifyReadingChange } from "./reading-changes";
import { encodeMeterPhoto } from "./reading-photo";

type SubmittedReading = Pick<
  Tables<"readings">,
  "id" | "branch_id" | "reading_type" | "material_id" | "value" | "unit" | "recorded_at" | "note"
> & { photo_path?: string };

export const occupiedTime =
  "Für diesen Zeitpunkt gibt es bereits einen Eintrag. Bitte den Verlauf und die Ablesezeit prüfen.";

export class UnconfirmedReading extends Error {
  constructor(readonly submitted: SubmittedReading) {
    super(
      "Die Bestätigung fehlt. Bitte nach Wiederherstellung der Verbindung die Speicherung prüfen.",
    );
  }
}

// The database clock is authoritative. A closed-month rejection is definitive,
// even when the response arrives with HTTP 500 after a client-side check.
export function checkMonthRejection(error?: { code?: string; message?: string } | null) {
  if (error?.code === "P0001" && error.message?.startsWith("Abschlussstand gesperrt.")) {
    throw new Error(
      "Dieser Ablesetag gehört zum festgeschriebenen Monatsübergang und kann nicht mehr geändert werden.",
    );
  }
  if (error?.code === "P0001" && error.message?.startsWith("Monat abgeschlossen")) {
    throw new Error(monthClosed);
  }
}

export function uncertainResponse(status: number) {
  return status === 0 || status === 408 || status === 429 || status >= 500;
}

// Checking a lost reply must never submit a second write. The row may
// have been corrected in the meantime, so compare all fields, not just its ID.
export async function verifyReading(submitted: SubmittedReading) {
  const request = async () =>
    supabase
      .from("readings")
      .select("id,branch_id,reading_type,material_id,value,unit,recorded_at,note,photo_path")
      .eq("branch_id", submitted.branch_id)
      .eq("id", submitted.id)
      .maybeSingle();
  const response = await request().catch(() => null);
  if (!response || response.error) throw new UnconfirmedReading(submitted);
  const saved = response.data;
  if (!saved) {
    throw new Error("Eintrag nicht gefunden. Bitte die Eingabe prüfen und erneut speichern.");
  }
  if (
    saved.id !== submitted.id ||
    saved.branch_id !== submitted.branch_id ||
    saved.reading_type !== submitted.reading_type ||
    saved.material_id !== submitted.material_id ||
    saved.unit !== submitted.unit ||
    Number(saved.value) !== submitted.value ||
    !sameReadingTime(saved.recorded_at, submitted.recorded_at) ||
    saved.note !== submitted.note ||
    (submitted.photo_path !== undefined && saved.photo_path !== submitted.photo_path)
  ) {
    throw new Error("Ein abweichender Eintrag wurde gespeichert. Bitte den Verlauf prüfen.");
  }
  notifyReadingChange();
}

type Neighbor = Pick<SubmittedReading, "id" | "unit" | "recorded_at"> & { value: number | string };

export function expectedNeighbor(row: Neighbor | null) {
  return row && { id: row.id, value: row.value, unit: row.unit, recorded_at: row.recorded_at };
}

export const meterResetRequired = "Der Zählerstand fällt. Bitte Eingabe und Zählerwechsel prüfen.";

export async function insertReading(
  submitted: SubmittedReading,
  prior: Neighbor | null,
  next: Neighbor | null,
  confirmReset = false,
  photo?: File | null,
) {
  assertReadingWritable(submitted.recorded_at);
  if (photo && submitted.reading_type === "betriebsmittel") {
    throw new Error("Ein Zählerfoto ist nur für Strom oder Wasser möglich.");
  }
  const jpeg = photo ? await encodeMeterPhoto(photo) : null;
  // Both nulls are explicit expectations. A concurrent insert at either side of
  // a backfill must be detected in the very same transaction as the write.
  const client = supabase as unknown as {
    rpc(
      fn: "tnc_insert_checked_reading" | "tnc_insert_reading_with_photo",
      args: {
        p_photo?: string;
        p_reading: SubmittedReading & { expected_next: Neighbor | null; confirm_reset: boolean };
        p_previous: Neighbor | null;
      },
    ): PromiseLike<{
      data: string | null;
      error: { code?: string; message?: string } | null;
      status: number;
    }>;
  };
  const request = async () =>
    client.rpc(jpeg ? "tnc_insert_reading_with_photo" : "tnc_insert_checked_reading", {
      ...(jpeg && { p_photo: jpeg }),
      p_reading: {
        ...submitted,
        expected_next: expectedNeighbor(next),
        confirm_reset: confirmReset,
      },
      p_previous: expectedNeighbor(prior),
    });
  const response = await request().catch(() => null);
  checkMonthRejection(response?.error);
  if (response?.error?.code === "22003") throw new Error(meterResetRequired);
  if (response?.error?.code === "40001") {
    throw new Error("Der letzte Stand hat sich geändert. Bitte den aktuellen Stand prüfen.");
  }
  if (
    !response ||
    (response.error && uncertainResponse(response.status)) ||
    (!response.error && response.data !== submitted.id)
  ) {
    // Never re-upload after a lost reply. Verify the server-owned reference,
    // keeping the JPEG itself out of the verification request.
    await verifyReading(
      jpeg ? { ...submitted, photo_path: `meter/${submitted.id}.jpg` } : submitted,
    );
    return;
  }
  const { error } = response;
  if (
    error?.code === "23514" &&
    /^Für diesen Standort ist kein (Strom|Wasser)zähler aktiviert[.]$/.test(error.message ?? "")
  ) {
    throw new Error(error.message);
  }
  if (error?.code === "23505") {
    throw new Error(
      error.message?.includes("readings_unique_series_time")
        ? occupiedTime
        : "Eine Ablesung wurde bereits gespeichert. Bitte den aktuellen Stand prüfen.",
    );
  }
  if (error) {
    throw new Error(
      "Die Ablesung konnte nicht gespeichert werden. Ihr Zugriff oder die Eingabe wurde serverseitig abgelehnt.",
    );
  }
  notifyReadingChange();
}
