import { supabase } from "@/integrations/supabase/client";
import type { Tables } from "@/integrations/supabase/types";
import { notifyReadingChange } from "./reading-changes";

type SubmittedReading = Pick<
  Tables<"readings">,
  "id" | "branch_id" | "reading_type" | "material_id" | "value" | "unit" | "recorded_at" | "note"
>;

export const occupiedTime =
  "Für diesen Zeitpunkt gibt es bereits einen Eintrag. Bitte den Verlauf und die Ablesezeit prüfen.";

export class UnconfirmedReading extends Error {
  constructor(readonly submitted: SubmittedReading) {
    super(
      "Die Bestätigung fehlt. Bitte nach Wiederherstellung der Verbindung die Speicherung prüfen.",
    );
  }
}

export function uncertainResponse(status: number) {
  return status === 0 || status === 408 || status === 429 || status >= 500;
}

// Checking a lost reply must never submit a second write. An ID alone is
// insufficient: competing readers on the same baseline deliberately share it.
export async function verifyReading(submitted: SubmittedReading) {
  const request = async () =>
    supabase
      .from("readings")
      .select("id,branch_id,reading_type,material_id,value,unit,recorded_at,note")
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
    Date.parse(saved.recorded_at) !== Date.parse(submitted.recorded_at) ||
    saved.note !== submitted.note
  ) {
    throw new Error("Ein abweichender Eintrag wurde gespeichert. Bitte den Verlauf prüfen.");
  }
  notifyReadingChange();
}

export async function insertReading(submitted: SubmittedReading) {
  const request = async () => supabase.from("readings").insert(submitted);
  const response = await request().catch(() => null);
  if (!response || (response.error && uncertainResponse(response.status))) {
    await verifyReading(submitted);
    return;
  }
  const { error } = response;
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
