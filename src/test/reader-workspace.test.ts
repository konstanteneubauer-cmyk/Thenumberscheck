import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const rpc = vi.hoisted(() => vi.fn());
const insert = vi.hoisted(() => vi.fn());
vi.mock("@/lib/live-reading", () => ({ latestReceived: async () => null }));
const updateUser = vi.hoisted(() => vi.fn());
const getSession = vi.hoisted(() => vi.fn());
vi.mock("@/integrations/supabase/client", () => ({
  supabase: { rpc, auth: { updateUser, getSession } },
}));

import {
  completeReaderPasswordChange,
  ensureReaderPasswordChangeSession,
  loadReaderWorkspace,
  ReaderRefreshError,
  saveReaderReading,
  observedReadings,
  validateReaderPassword,
  validateReading,
} from "@/lib/reader-workspace";

const branchId = "11111111-1111-4111-8111-111111111111";
const materialId = "22222222-2222-4222-8222-222222222222";
const past = "2026-12-01T10:30";

beforeEach(() => {
  vi.setSystemTime(new Date("2026-12-15T12:00:00Z"));
  vi.clearAllMocks();
  insert.mockResolvedValue({ error: null });
  rpc.mockImplementation(async (name, args) => {
    if (name !== "tnc_insert_checked_reading") return { data: null, error: null };
    expect(args.p_previous).toBeNull();
    expect(args.p_reading).toMatchObject({ expected_next: null, confirm_reset: false });
    const result = await insert(args.p_reading);
    return { ...result, data: result.error ? null : args.p_reading.id };
  });
  getSession.mockResolvedValue({ data: { session: { access_token: "reader-token" } } });
});
afterEach(() => {
  vi.useRealTimers();
});

describe("reader workspace rules", () => {
  it.each([0, 408, 429, 503])("recognizes temporary refresh failures (%i)", async (status) => {
    rpc.mockResolvedValue({ status, error: { message: "Unavailable" } });
    await expect(loadReaderWorkspace()).rejects.toBeInstanceOf(ReaderRefreshError);
  });

  it.each([401, 403])("never treats refused access as temporary (%i)", async (status) => {
    rpc.mockResolvedValue({ status, error: { message: "Unauthorized" } });
    await expect(loadReaderWorkspace()).rejects.not.toBeInstanceOf(ReaderRefreshError);
  });

  it("rejects stock from closed and expired months but accepts the current Berlin month exactly", async () => {
    const stock = {
      branchId,
      readingType: "betriebsmittel" as const,
      materialId,
      value: "2",
      unit: "kg",
      note: "",
    };
    for (const recordedAt of [
      "2025-10-31T22:59:59.999Z",
      "2025-10-31T23:00:00Z",
      "2026-11-30T22:59:59.999Z",
    ]) {
      await expect(
        saveReaderReading({ ...observedReadings(), ...stock, recordedAt }),
      ).rejects.toThrow("Monat abgeschlossen");
    }
    expect(insert).not.toHaveBeenCalled();
    await saveReaderReading({
      ...observedReadings(),
      ...stock,
      recordedAt: "2026-11-30T23:00:00Z",
    });
    expect(insert).toHaveBeenCalledTimes(1);
  });

  it("requires a strong own password and matching confirmation", () => {
    expect(validateReaderPassword("kurz", "kurz")).toContain("12");
    expect(validateReaderPassword("ohnegrossbuchstaben1", "ohnegrossbuchstaben1")).toContain(
      "Groß",
    );
    expect(validateReaderPassword("SicheresKennwort1", "anders")).toContain("nicht");
    expect(validateReaderPassword("SicheresKennwort1", "SicheresKennwort1")).toBeNull();
  });

  it("rejects invalid, future and incomplete readings", () => {
    expect(
      validateReading({
        value: "-1",
        recordedAt: past,
        readingType: "strom",
        materialId: null,
        note: "",
      }),
    ).toContain("gültigen");
    expect(
      validateReading({
        value: "12",
        recordedAt: "2999-01-01T10:00",
        readingType: "strom",
        materialId: null,
        note: "",
      }),
    ).toContain("Zukunft");
    expect(
      validateReading({
        value: "12",
        recordedAt: past,
        readingType: "betriebsmittel",
        materialId: null,
        note: "",
      }),
    ).toContain("Betriebsmittel");
  });

  it("writes only the assigned branch with the fixed electricity unit", async () => {
    await saveReaderReading({
      ...observedReadings(),
      branchId,
      readingType: "strom",
      materialId: null,
      value: "123,45",
      unit: "kWh",
      recordedAt: past,
      note: " Kontrolle ",
    });
    expect(insert).toHaveBeenCalledWith({
      expected_next: null,
      confirm_reset: false,
      id: expect.any(String),
      branch_id: branchId,
      material_id: null,
      reading_type: "strom",
      value: 123.45,
      unit: "kWh",
      recorded_at: "2026-12-01T09:30:00.000Z",
      note: "Kontrolle",
    });
  });

  it.each([
    ["1.623", 1623],
    [" 1.623,22 ", 1623.22],
    ["1.234.567,890", 1234567.89],
    ["1.000.000.000", 1_000_000_000],
    ["1,623", 1.623],
    ["1623.22", 1623.22],
    ["0.125", 0.125],
    ["1234.567", 1234.567],
    ["0", 0],
  ] as const)(
    "sends %s with the same interpretation for meters and stock",
    async (value, expected) => {
      for (const [readingType, unit] of [
        ["strom", "kWh"],
        ["wasser", "m³"],
        ["betriebsmittel", "kg"],
      ] as const) {
        await saveReaderReading({
          ...observedReadings(),
          branchId,
          readingType,
          materialId: readingType === "betriebsmittel" ? materialId : null,
          value,
          unit,
          recordedAt: past,
          note: "",
        });
        expect(insert).toHaveBeenLastCalledWith(
          expect.objectContaining({ value: expected, reading_type: readingType, unit }),
        );
      }
    },
  );

  it.each(["", "  ", "-1", "1.23,45", "1.234.56", "1,23.4", "1e3", "0xff", "1.000.000.001"])(
    "rejects malformed or out-of-range readings like %s before writing",
    async (value) => {
      await expect(
        saveReaderReading({
          ...observedReadings(),
          branchId,
          readingType: "strom",
          materialId: null,
          value,
          unit: "kWh",
          recordedAt: past,
          note: "",
        }),
      ).rejects.toThrow("gültigen");
      expect(insert).not.toHaveBeenCalled();
    },
  );

  it("uses the selected company material for material readings", async () => {
    await saveReaderReading({
      ...observedReadings(),
      branchId,
      readingType: "betriebsmittel",
      materialId,
      value: "4",
      unit: "kg",
      recordedAt: past,
      note: "",
    });
    expect(insert).toHaveBeenCalledWith(
      expect.objectContaining({
        branch_id: branchId,
        material_id: materialId,
        reading_type: "betriebsmittel",
        unit: "kg",
      }),
    );
  });

  it("blocks the reading write when server-side access or validation fails", async () => {
    insert.mockResolvedValue({ error: { message: "row-level security" } });
    await expect(
      saveReaderReading({
        ...observedReadings(),
        branchId,
        readingType: "wasser",
        materialId: null,
        value: "8",
        unit: "m³",
        recordedAt: past,
        note: "",
      }),
    ).rejects.toThrow("serverseitig abgelehnt");
  });

  it("keeps a simulated foreign branch write blocked by server-side RLS", async () => {
    insert.mockResolvedValue({ error: { message: "new row violates row-level security policy" } });
    await expect(
      saveReaderReading({
        ...observedReadings(),
        branchId: "99999999-9999-4999-8999-999999999999",
        readingType: "strom",
        materialId: null,
        value: "99",
        unit: "kWh",
        recordedAt: past,
        note: "",
      }),
    ).rejects.toThrow("serverseitig abgelehnt");
  });

  it("reports revoked access and never turns it into an empty healthy workspace", async () => {
    rpc.mockResolvedValue({ data: null, error: { message: "reader access revoked" } });
    await expect(loadReaderWorkspace()).rejects.toThrow("nicht aktiv");
  });

  it("checks a fresh post-reset session before changing the password", async () => {
    const fetchMock = vi.fn().mockResolvedValue({ ok: true, json: async () => ({ ok: true }) });
    vi.stubGlobal("fetch", fetchMock);
    await ensureReaderPasswordChangeSession();
    const [, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(JSON.parse(String(init.body))).toEqual({ action: "prepare-password-change" });
    expect(rpc).not.toHaveBeenCalledWith("tnc_reader_assert_password_change_session");
  });

  it("clears mandatory password state only through the authenticated server proof", async () => {
    const fetchMock = vi.fn().mockResolvedValue({ ok: true, json: async () => ({ ok: true }) });
    vi.stubGlobal("fetch", fetchMock);
    await completeReaderPasswordChange();
    expect(rpc).not.toHaveBeenCalledWith("tnc_reader_complete_password_change");
    const [endpoint, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(endpoint).toBe("/api/public/team-access");
    expect(init.headers).toEqual({
      "Content-Type": "application/json",
      Authorization: "Bearer reader-token",
    });
    expect(JSON.parse(String(init.body))).toEqual({ action: "complete-password-change" });
    expect(String(init.body)).not.toContain("userId");
    expect(String(init.body)).not.toContain("sessionId");
  });
});
