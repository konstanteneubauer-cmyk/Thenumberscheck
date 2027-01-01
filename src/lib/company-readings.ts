import { cleaningIndustry, cleaningSite, storedCleaningSite } from "./cleaning-sites";
import { setupRows } from "./company-rows";
import type { Tables } from "@/integrations/supabase/types";
import { assertReadingWritable, sameReadingTime } from "./reading-time";
import { supabase } from "@/integrations/supabase/client";
import { notifyReadingChange } from "./reading-changes";
import {
  checkMonthRejection,
  expectedNeighbor,
  meterResetRequired,
  occupiedTime,
  uncertainResponse,
} from "./reading-write";
import { readingSchema, type ReadingType } from "@/lib/reader-workspace";

export async function loadReadingSites(companyId: string) {
  const failure = "Die Standortdaten konnten nicht geladen werden.";
  const [branches, materials] = await Promise.all([
    setupRows<
      Pick<Tables<"branches">, "id" | "name" | "city" | "capacity_counts"> & {
        companies: { company_setup: { industry: string | null } | null } | null;
      }
    >(
      (from, to) =>
        supabase
          .from("branches")
          .select("id,name,city,capacity_counts,companies!inner(company_setup(industry))")
          .eq("company_id", companyId)
          .order("name")
          .order("id")
          .range(from, to),
      failure,
    ),
    setupRows<Pick<Tables<"materials">, "id" | "name" | "unit">>(
      (from, to) =>
        supabase
          .from("materials")
          .select("id,name,unit")
          .eq("company_id", companyId)
          .eq("active", true)
          .order("name")
          .order("id")
          .range(from, to),
      failure,
    ),
  ]);
  return {
    branches: branches.map(({ companies, capacity_counts, ...branch }) => ({
      ...branch,
      ...(companies?.company_setup?.industry === cleaningIndustry && {
        cleaningSite: cleaningSite(storedCleaningSite(capacity_counts)),
      }),
    })),
    materials,
  };
}

type Position = { recorded_at: string; id: string };
export type HistoryCursor = Position & { expected?: Position };
const pageSize = 500;

export async function loadSiteReadings(
  branchId: string,
  before: HistoryCursor | null,
  type: ReadingType,
  order: "id" | "recent" = "id",
) {
  let query = supabase
    .from("readings")
    .select("id,reading_type,value,unit,recorded_at,note,material_id,photo_path,materials(name)")
    .eq("branch_id", branchId)
    .eq("reading_type", type)
    .limit(pageSize + 1);
  // A correction changes recorded_at, never the ID. Page by the immutable
  // ID in both directions of a move, sorting the full history only at the end.
  // Only short stock lookups need the newest counts first for early stopping.
  if (order === "recent") {
    query = query.order("recorded_at", { ascending: false });
    if (before) {
      query = query.or(
        `recorded_at.lt.${before.recorded_at},and(recorded_at.eq.${before.recorded_at},id.lt.${before.id})`,
      );
    }
  } else if (before) query = query.lt("id", before.id);
  query = query.order("id", { ascending: false });
  const { data, error } = await query;
  if (error) throw new Error("Der Verlauf konnte nicht geladen werden.");
  const readings = data.slice(0, pageSize).map(({ materials, ...reading }) => ({
    ...readingSchema.parse({ ...reading, material_name: materials?.name ?? null }),
    material_id: reading.material_id,
    photo_path: reading.photo_path,
  }));
  const last = readings.at(-1);
  // The extra row already fetched for pagination also lets the next query
  // detect a boundary that shifted under us.
  const nextRow = data[pageSize];
  const next =
    last && nextRow
      ? {
          recorded_at: last.recorded_at,
          id: last.id,
          expected: { id: nextRow.id, recorded_at: nextRow.recorded_at },
        }
      : null;
  return { readings, next };
}

export type SiteReading = Awaited<ReturnType<typeof loadSiteReadings>>["readings"][number];

type Change = {
  value: number;
  recordedAt: string;
  note: string | null;
  neighbors?: { previous: SiteReading | null; next: SiteReading | null; confirmReset: boolean };
} | null;

export class UnconfirmedChange extends Error {
  constructor(readonly verify: () => Promise<void>) {
    super("Bestätigung fehlt. Bitte nach Wiederherstellung der Verbindung die Änderung prüfen.");
  }
}

async function verifyChange(branch: string, original: SiteReading, update: Change) {
  const unknown = () => new UnconfirmedChange(() => verifyChange(branch, original, update));
  const read = async () =>
    supabase
      .from("readings")
      .select("id,branch_id,reading_type,material_id,value,unit,recorded_at,note")
      .eq("branch_id", branch)
      .eq("id", original.id)
      .maybeSingle();
  const response = await read().catch(() => null);
  if (!response || response.error) throw unknown();
  const row = response.data;
  if (!row && !update) {
    // An empty result can also indicate lost access. Require the site to be
    // readable before treating absence as confirmation of a deletion.
    const site = async () => supabase.from("branches").select("id").eq("id", branch);
    const result = await site().catch(() => null);
    if (!result || result.error || !result.data?.some((s) => s.id === branch)) throw unknown();
    return;
  }
  if (
    row &&
    update &&
    row.id === original.id &&
    row.branch_id === branch &&
    row.reading_type === original.reading_type &&
    row.unit === original.unit &&
    row.material_id === original.material_id &&
    Number(row.value) === update.value &&
    sameReadingTime(row.recorded_at, update.recordedAt) &&
    row.note === update.note
  )
    return;
  throw new Error("Die Änderung ist im Verlauf nicht bestätigt. Bitte den aktuellen Stand prüfen.");
}

export async function manageReading(branch: string, original: SiteReading, update: Change) {
  assertReadingWritable(original.recorded_at);
  if (update) assertReadingWritable(update.recordedAt);
  const args = {
    p_id: original.id,
    p_branch: branch,
    p_old_value: Number(original.value),
    p_old_recorded_at: original.recorded_at,
    p_old_note: original.note ?? "",
    p_delete: update === null,
    p_value: update?.value ?? Number(original.value),
    p_recorded_at: update?.recordedAt ?? original.recorded_at,
    p_note: update?.note ?? "",
  };
  const write = async () => {
    const neighbors = update?.neighbors;
    if (!neighbors) return supabase.rpc("tnc_manage_reading", args);

    // Check exactly the neighbors displayed when confirming a correction.
    // The existing generated client types predate this RPC.
    const checkedArgs = {
      ...args,
      p_neighbors: {
        previous: expectedNeighbor(neighbors.previous),
        next: expectedNeighbor(neighbors.next),
        confirm_reset: neighbors.confirmReset,
      },
    };
    const client = supabase as unknown as {
      rpc(
        name: "tnc_manage_checked_reading",
        params: typeof checkedArgs,
      ): PromiseLike<{
        status: number;
        data: boolean | null;
        error: { code?: string; message: string } | null;
      }>;
    };
    return client.rpc("tnc_manage_checked_reading", checkedArgs);
  };
  const response = await write().catch(() => null);
  checkMonthRejection(response?.error);
  // A database conflict can arrive as HTTP 500. Its outcome is known.
  const code = response?.error?.code;
  if (code === "40001" || code === "22003") {
    notifyReadingChange();
    throw new Error(
      code === "40001"
        ? "Eine angrenzende Ablesung hat sich geändert. Bitte den Verlauf prüfen und erneut speichern."
        : meterResetRequired,
    );
  }
  if (
    !response ||
    (response.error ? uncertainResponse(response.status) : typeof response.data !== "boolean")
  ) {
    await verifyChange(branch, original, update);
    return;
  }
  const { data, error } = response;
  if (error?.code === "23505") throw new Error(occupiedTime);
  if (error)
    throw new Error(
      error.code === "22023"
        ? error.message
        : "Änderung nicht gespeichert. Bitte Zugriffsrechte prüfen.",
    );
  if (!data)
    throw new Error(
      "Die Ablesung wurde inzwischen geändert oder gelöscht. Bitte den Verlauf neu öffnen.",
    );
}

export { readingPhoto } from "./reading-photo";
