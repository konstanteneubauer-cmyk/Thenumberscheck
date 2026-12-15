import { beforeEach, expect, it, vi } from "vitest";
import {
  insertReading,
  occupiedTime,
  UnconfirmedReading,
  verifyReading,
} from "@/lib/reading-write";

const db = vi.hoisted(() => ({
  insert: vi.fn(),
  rpc: vi.fn(),
  eq: vi.fn().mockReturnThis(),
  maybeSingle: vi.fn(),
  notify: vi.fn(),
}));
vi.mock("@/integrations/supabase/client", () => ({
  supabase: { rpc: db.rpc, from: () => ({ insert: db.insert, select: () => db }) },
}));
vi.mock("@/lib/reading-changes", () => ({ notifyReadingChange: db.notify }));

const sent = {
  id: "reading",
  branch_id: "location",
  reading_type: "strom",
  recorded_at: "2026-12-15T12:30:00.000Z",
  unit: "kWh",
  value: 1675.33375,
  material_id: null,
  note: null,
} as const;
const stored = { ...sent, recorded_at: "2026-12-15T13:30:00+01:00" };
const lost = { error: { message: "no reply" }, status: 503 };

beforeEach(() => {
  vi.clearAllMocks();
  db.insert.mockResolvedValue(lost);
  db.maybeSingle.mockResolvedValue({ data: stored, error: null });
});

it.each([0, 408, 503])(
  "checks a lost reply (%i) by branch and ID without resubmitting",
  async (status) => {
    db.insert.mockResolvedValueOnce({ ...lost, status });
    await insertReading(sent);
    expect(db.insert).toHaveBeenCalledExactlyOnceWith(sent);
    expect(db.eq).toHaveBeenCalledWith("branch_id", sent.branch_id);
    expect(db.eq).toHaveBeenCalledWith("id", sent.id);
    expect(db.notify).toHaveBeenCalledTimes(1);
  },
);

it("allows a read-only check after a failed write response and failed readback", async () => {
  db.insert.mockRejectedValueOnce(new Error("offline"));
  db.maybeSingle.mockRejectedValueOnce(new Error("offline")).mockResolvedValueOnce(lost);
  const failure = await insertReading(sent).catch((error: unknown) => error);
  if (!(failure instanceof UnconfirmedReading)) throw new Error("Missing pending reading");
  expect(failure.submitted).toEqual(sent);
  await expect(verifyReading(failure.submitted)).rejects.toBeInstanceOf(UnconfirmedReading);
  expect(db.notify).not.toHaveBeenCalled();
  await verifyReading(failure.submitted);
  expect(db.insert).toHaveBeenCalledTimes(1);
  expect(db.notify).toHaveBeenCalledTimes(1);
});

it.each([
  { id: "another" },
  { branch_id: "other" },
  { reading_type: "wasser" },
  { value: 1675.3337 },
  { unit: "m³" },
  { material_id: "soap" },
  { recorded_at: "2026-12-15T12:31:00Z" },
  { note: "different" },
])("rejects a conflicting readback with %j", async (change) => {
  db.maybeSingle.mockResolvedValueOnce({ data: { ...stored, ...change }, error: null });
  await expect(insertReading(sent)).rejects.toThrow("abweichender Eintrag");
  expect(db.insert).toHaveBeenCalledTimes(1);
  expect(db.notify).not.toHaveBeenCalled();
});

it("allows a user retry after a confirmed missing entry", async () => {
  db.maybeSingle.mockResolvedValueOnce({ data: null, error: null });
  await expect(insertReading(sent)).rejects.toThrow("nicht gefunden");
  expect(db.notify).not.toHaveBeenCalled();
  expect(db.insert).toHaveBeenCalledTimes(1);
  db.insert.mockResolvedValueOnce({ status: 201, error: null });
  await insertReading(sent);
  expect(db.notify).toHaveBeenCalledTimes(1);
  expect(db.maybeSingle).toHaveBeenCalledTimes(1);
});

it.each([
  ["readings_unique_series_time", occupiedTime],
  ["readings_pkey", "aktuellen Stand prüfen"],
])("does not re-submit or confirm a duplicate on %s", async (constraint, message) => {
  db.insert.mockResolvedValueOnce({ status: 409, error: { code: "23505", message: constraint } });
  await expect(insertReading(sent)).rejects.toThrow(message);
  expect(db.insert).toHaveBeenCalledTimes(1);
  expect(db.maybeSingle).not.toHaveBeenCalled();
  expect(db.notify).not.toHaveBeenCalled();
});

it("checks the exact meter reading in the same transaction, including null for a first reading", async () => {
  db.rpc.mockResolvedValueOnce({ status: 200, data: sent.id, error: null });
  await insertReading(sent, null);
  expect(db.rpc).toHaveBeenCalledWith("tnc_insert_checked_reading", {
    p_reading: sent,
    p_previous: null,
  });
  expect(db.insert).not.toHaveBeenCalled();
  expect(db.notify).toHaveBeenCalledTimes(1);
});

it("distinguishes a server-side correction of a prior reading from lost confirmation", async () => {
  const prior = {
    id: "baseline",
    value: 1500.13,
    unit: "kWh",
    recorded_at: "2026-12-01T10:00:00Z",
  };
  db.rpc.mockResolvedValueOnce({ status: 500, data: null, error: { code: "40001" } });
  await expect(insertReading(sent, prior)).rejects.toThrow("Stand hat sich geändert");
  expect(db.rpc).toHaveBeenCalledWith("tnc_insert_checked_reading", {
    p_reading: sent,
    p_previous: prior,
  });
  expect(db.maybeSingle).not.toHaveBeenCalled();
  expect(db.notify).not.toHaveBeenCalled();
});

it("confirms a lost RPC reply by re-reading the exact row", async () => {
  db.rpc.mockRejectedValueOnce(new Error("network"));
  await insertReading(sent, null);
  expect(db.maybeSingle).toHaveBeenCalledTimes(1);
  expect(db.rpc).toHaveBeenCalledTimes(1);
  expect(db.notify).toHaveBeenCalledTimes(1);
});
