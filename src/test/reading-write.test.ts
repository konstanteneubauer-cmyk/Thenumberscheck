import { afterEach, beforeEach, expect, it, vi } from "vitest";
import {
  insertReading,
  occupiedTime,
  UnconfirmedReading,
  verifyReading,
} from "@/lib/reading-write";

const db = vi.hoisted(() => ({
  rpc: vi.fn(),
  eq: vi.fn().mockReturnThis(),
  maybeSingle: vi.fn(),
  notify: vi.fn(),
}));
vi.mock("@/integrations/supabase/client", () => ({
  supabase: { rpc: db.rpc, from: () => ({ select: () => db }) },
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
const payload = {
  p_previous: null,
  p_reading: { ...sent, expected_next: null, confirm_reset: false },
};
const stored = { ...sent, recorded_at: "2026-12-15T13:30:00+01:00" };
const lost = { error: { message: "no reply" }, status: 503 };

beforeEach(() => {
  vi.setSystemTime(new Date("2026-12-15T13:00:00Z"));
  vi.clearAllMocks();
  db.rpc.mockResolvedValue(lost);
  db.maybeSingle.mockResolvedValue({ data: stored, error: null });
});

afterEach(() => vi.useRealTimers());

it("sends a confirmed photo with the checked reading and verifies its reference after a lost reply", async () => {
  const file = new File(["picture"], "local.jpg", { type: "image/jpeg" });
  db.maybeSingle.mockResolvedValueOnce({
    data: { ...stored, photo_path: "meter/reading.jpg" },
    error: null,
  });
  await insertReading(sent, null, null, false, file);
  expect(db.rpc).toHaveBeenCalledExactlyOnceWith("tnc_insert_reading_with_photo", {
    ...payload,
    p_photo: btoa("picture"),
  });
  expect(db.notify).toHaveBeenCalledOnce();
});

it("never marks an unconfirmed save successful when only the number was found", async () => {
  const file = new File(["picture"], "local.jpg", { type: "image/jpeg" });
  await expect(insertReading(sent, null, null, false, file)).rejects.toThrow(
    "abweichender Eintrag",
  );
  expect(db.rpc).toHaveBeenCalledOnce();
  expect(db.notify).not.toHaveBeenCalled();
});

it("does not silently drop a rejected photo or attach it to a stock count", async () => {
  const file = new File(["picture"], "local.jpg", { type: "image/jpeg" });
  await expect(
    insertReading({ ...sent, reading_type: "betriebsmittel" }, null, null, false, file),
  ).rejects.toThrow("Strom oder Wasser");
  const large = new File([new Uint8Array(512 * 1024 + 1)], "large.jpg", { type: "image/jpeg" });
  await expect(insertReading(sent, null, null, false, large)).rejects.toThrow("Foto entfernen");
  expect(db.rpc).not.toHaveBeenCalled();
});

it.each([0, 408, 503])(
  "checks a lost reply (%i) by branch and ID without resubmitting",
  async (status) => {
    db.rpc.mockResolvedValueOnce({ ...lost, status });
    await insertReading(sent, null, null);
    expect(db.rpc).toHaveBeenCalledExactlyOnceWith("tnc_insert_checked_reading", payload);
    expect(db.eq).toHaveBeenCalledWith("branch_id", sent.branch_id);
    expect(db.eq).toHaveBeenCalledWith("id", sent.id);
    expect(db.notify).toHaveBeenCalledTimes(1);
  },
);

it("allows a read-only check after a failed write response and failed readback", async () => {
  db.rpc.mockRejectedValueOnce(new Error("offline"));
  db.maybeSingle.mockRejectedValueOnce(new Error("offline")).mockResolvedValueOnce(lost);
  const failure = await insertReading(sent, null, null).catch((error: unknown) => error);
  if (!(failure instanceof UnconfirmedReading)) throw new Error("Missing pending reading");
  expect(failure.submitted).toEqual(sent);
  await expect(verifyReading(failure.submitted)).rejects.toBeInstanceOf(UnconfirmedReading);
  expect(db.notify).not.toHaveBeenCalled();
  await verifyReading(failure.submitted);
  expect(db.rpc).toHaveBeenCalledTimes(1);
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
  { recorded_at: "2026-12-15T13:30:00.000123+01:00" },
  { note: "different" },
])("rejects a conflicting readback with %j", async (change) => {
  db.maybeSingle.mockResolvedValueOnce({ data: { ...stored, ...change }, error: null });
  await expect(insertReading(sent, null, null)).rejects.toThrow("abweichender Eintrag");
  expect(db.rpc).toHaveBeenCalledTimes(1);
  expect(db.notify).not.toHaveBeenCalled();
});

it("allows a user retry after a confirmed missing entry", async () => {
  db.maybeSingle.mockResolvedValueOnce({ data: null, error: null });
  await expect(insertReading(sent, null, null)).rejects.toThrow("nicht gefunden");
  expect(db.notify).not.toHaveBeenCalled();
  expect(db.rpc).toHaveBeenCalledTimes(1);
  db.rpc.mockResolvedValueOnce({ status: 200, data: sent.id, error: null });
  await insertReading(sent, null, null);
  expect(db.notify).toHaveBeenCalledTimes(1);
  expect(db.maybeSingle).toHaveBeenCalledTimes(1);
});

it.each([
  ["readings_unique_series_time", occupiedTime],
  ["readings_pkey", "aktuellen Stand prüfen"],
])("does not re-submit or confirm a duplicate on %s", async (constraint, message) => {
  db.rpc.mockResolvedValueOnce({ status: 409, error: { code: "23505", message: constraint } });
  await expect(insertReading(sent, null, null)).rejects.toThrow(message);
  expect(db.rpc).toHaveBeenCalledTimes(1);
  expect(db.maybeSingle).not.toHaveBeenCalled();
  expect(db.notify).not.toHaveBeenCalled();
});

it("checks the exact meter reading in the same transaction, including null for a first reading", async () => {
  db.rpc.mockResolvedValueOnce({ status: 200, data: sent.id, error: null });
  await insertReading(sent, null, null);
  expect(db.rpc).toHaveBeenCalledWith("tnc_insert_checked_reading", {
    p_reading: payload.p_reading,
    p_previous: null,
  });
  expect(db.rpc).toHaveBeenCalledTimes(1);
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
  await expect(insertReading(sent, prior, null)).rejects.toThrow("Stand hat sich geändert");
  expect(db.rpc).toHaveBeenCalledWith("tnc_insert_checked_reading", {
    p_reading: payload.p_reading,
    p_previous: prior,
  });
  expect(db.maybeSingle).not.toHaveBeenCalled();
  expect(db.notify).not.toHaveBeenCalled();
});

it("confirms a lost RPC reply by re-reading the exact row", async () => {
  db.rpc.mockRejectedValueOnce(new Error("network"));
  await insertReading(sent, null, null);
  expect(db.maybeSingle).toHaveBeenCalledTimes(1);
  expect(db.rpc).toHaveBeenCalledTimes(1);
  expect(db.notify).toHaveBeenCalledTimes(1);
});

it("handles an unconfirmed reset rejected in the checked transaction", async () => {
  db.rpc.mockResolvedValueOnce({ status: 400, data: null, error: { code: "22003" } });
  await expect(insertReading(sent, null, null)).rejects.toThrow("Zählerwechsel");
  expect(db.notify).not.toHaveBeenCalled();
  expect(db.maybeSingle).not.toHaveBeenCalled();
});

it("checks the month again just before insert and allows only readback after rollover", async () => {
  vi.setSystemTime(new Date("2026-12-31T23:00:00Z"));
  await expect(insertReading(sent, null, null)).rejects.toThrow("Monat abgeschlossen");
  expect(db.rpc).not.toHaveBeenCalled();
  await verifyReading(sent);
  expect(db.notify).toHaveBeenCalledTimes(1);
});

it("does not mistake the server's month lock for a lost reply", async () => {
  db.rpc.mockResolvedValueOnce({
    status: 500,
    error: { code: "P0001", message: "Monat abgeschlossen. Keine Änderungen." },
  });
  await expect(insertReading(sent, null, null)).rejects.toThrow("Monat abgeschlossen");
  expect(db.maybeSingle).not.toHaveBeenCalled();
  expect(db.notify).not.toHaveBeenCalled();
});

it("shows a definite archived opening rejection instead of retrying an ambiguous save", async () => {
  db.rpc.mockResolvedValue({
    status: 500,
    error: {
      code: "P0001",
      message:
        "Abschlussstand gesperrt. Dieser Ablesetag gehört zum festgeschriebenen Monatsübergang.",
    },
  });
  await expect(
    insertReading({ ...sent, recorded_at: "2026-12-01T04:30:00Z" }, null, null),
  ).rejects.toThrow("festgeschriebenen Monatsübergang");
  expect(db.rpc).toHaveBeenCalledTimes(1);
  expect(db.maybeSingle).not.toHaveBeenCalled();
});
