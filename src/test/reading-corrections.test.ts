import { beforeEach, afterEach, expect, it, vi } from "vitest";
import { captureMinute, readingTime } from "@/lib/reading-time";
import { formatDateDe } from "@/lib/account-auth";
import { manageReading, UnconfirmedChange } from "@/lib/company-readings";
import { saveReaderReading, readingVersion } from "@/lib/reader-workspace";

const db = vi.hoisted(() => ({
  rpc: vi.fn(),
  select: vi.fn().mockReturnThis(),
  eq: vi.fn().mockReturnThis(),
  maybeSingle: vi.fn(),
  latest: vi.fn(),
  insert: vi.fn(),
  sites: vi.fn(),
}));
vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    rpc: db.rpc,
    from: (table: string) => (table === "branches" ? { select: () => ({ eq: db.sites }) } : db),
  },
}));
vi.mock("@/lib/live-reading", () => ({
  latestReceived: db.latest,
}));

const original = {
  id: "original",
  value: 123,
  reading_type: "strom" as const,
  unit: "kWh",
  material_id: null,
  material_name: null,
  photo_path: null,
  recorded_at: "2026-12-01T05:00:00Z",
  note: null,
};
const update = { value: 130.5, recordedAt: "2026-12-01T05:00:00.000Z", note: "Prüfung" };
const saved = { ...original, branch_id: "branch", value: update.value, note: update.note };
beforeEach(() => {
  vi.clearAllMocks();
  vi.setSystemTime(new Date("2026-12-15T12:00:00Z"));
  db.rpc.mockResolvedValue({ status: 503, error: { message: "offline" } });
  db.maybeSingle.mockResolvedValue({ data: saved, error: null });
  db.sites.mockResolvedValue({ data: [{ id: "branch" }], error: null });
});
afterEach(() => vi.useRealTimers());

it("confirms an edit even after a lost response by comparing its content", async () => {
  await manageReading("branch", original, update);
  expect(db.rpc).toHaveBeenCalledTimes(1);
  expect(db.eq).toHaveBeenCalledWith("branch_id", "branch");
  expect(db.eq).toHaveBeenCalledWith("id", "original");
});
it.each([
  { id: "other" },
  { branch_id: "other" },
  { value: 130.55 },
  { unit: "m³" },
  { recorded_at: "2026-12-01T05:01:00Z" },
  { recorded_at: "2026-12-01T05:00:00.000001Z" },
  { note: "other" },
])("rejects mismatches on edit verification (%j)", async (change) => {
  db.maybeSingle.mockResolvedValueOnce({ data: { ...saved, ...change }, error: null });
  await expect(manageReading("branch", original, update)).rejects.toThrow("Verlauf");
});
it("checks a deletion using an authorized site before confirming success", async () => {
  db.maybeSingle.mockResolvedValue({ data: null, error: null });
  db.sites.mockResolvedValueOnce({ data: [], error: null });
  await expect(manageReading("branch", original, null)).rejects.toBeInstanceOf(UnconfirmedChange);
  await expect(manageReading("branch", original, null)).resolves.toBeUndefined();
});
it("retries the read only after a temporary outage", async () => {
  db.rpc.mockRejectedValueOnce(new Error("offline"));
  db.maybeSingle.mockRejectedValueOnce(new Error("offline"));
  const error = await manageReading("branch", original, update).catch((e: unknown) => e);
  if (!(error instanceof UnconfirmedChange)) throw Error("missing retry");
  await error.verify();
  expect(db.rpc).toHaveBeenCalledTimes(1);
});
it("rechecks the corrected previous value at submit time", async () => {
  db.latest.mockResolvedValue({ ...original, value: 150 });
  await expect(
    saveReaderReading({
      nextVersion: "",
      previousId: original.id,
      previousVersion: readingVersion(original),
      branchId: "branch",
      recordedAt: "2026-12-14T06:00",
      readingType: "strom",
      materialId: null,
      value: "128",
      unit: "kWh",
      note: "",
    }),
  ).rejects.toThrow("geändert");
  expect(db.rpc).not.toHaveBeenCalled();
  expect(db.insert).not.toHaveBeenCalled();
});
it("uses the same Berlin day and hour as the reporting period", () => {
  expect(formatDateDe("2026-11-30T23:00:00Z")).toContain("01.12.2026, 00:00");
  expect(readingTime("2026-03-29T02:30").error).toContain("Zeitumstellung");
  vi.setSystemTime(new Date("2026-10-26T12:00Z"));
  expect(readingTime("2026-10-25T02:30").error).toContain("zweimal");
});
it.each(["2026-10-25T00:30:00.000Z", "2026-10-25T01:30:00.000Z"])(
  "preserves the original instant of %s",
  async (iso) => {
    vi.setSystemTime(new Date("2026-10-26T12:00Z"));
    const captured = captureMinute(new Date(iso));
    expect(captured.recordedAt).toBe("2026-10-25T02:30");
    expect(readingTime(captured.recordedAt, captured.occurrence)).toMatchObject({
      iso,
      error: null,
    });
  },
);

it.each([null, original])(
  "passes the verified baseline to the checked insert (%j)",
  async (prior) => {
    db.latest.mockResolvedValue(prior);
    db.rpc.mockImplementationOnce(async (_name, args) => ({
      data: args.p_reading.id,
      status: 200,
      error: null,
    }));
    await saveReaderReading({
      nextVersion: "",
      previousId: prior?.id ?? null,
      previousVersion: readingVersion(prior),
      branchId: "branch",
      recordedAt: "2026-12-14T06:00",
      readingType: "strom",
      materialId: null,
      value: "128",
      unit: "kWh",
      note: "",
    });
    expect(db.rpc).toHaveBeenCalledExactlyOnceWith("tnc_insert_checked_reading", {
      p_reading: expect.objectContaining({
        id: expect.any(String),
        expected_next: null,
        confirm_reset: false,
        value: 128,
        branch_id: "branch",
        recorded_at: "2026-12-14T05:00:00.000Z",
      }),
      p_previous: prior
        ? { id: prior.id, value: prior.value, recorded_at: prior.recorded_at, unit: prior.unit }
        : null,
    });
    expect(db.insert).not.toHaveBeenCalled();
  },
);

it.each([200, 204])("verifies the edited row when HTTP %i has no payload", async (status) => {
  db.rpc.mockResolvedValueOnce({ status, error: null, data: null });
  await manageReading("branch", original, update);
  expect(db.rpc).toHaveBeenCalledTimes(1);
  expect(db.maybeSingle).toHaveBeenCalledTimes(1);
});
it("keeps an explicit false response as an edit conflict", async () => {
  db.rpc.mockResolvedValueOnce({ status: 200, error: null, data: false });
  await expect(manageReading("branch", original, update)).rejects.toThrow("inzwischen");
  expect(db.maybeSingle).not.toHaveBeenCalled();
});

it("sends the displayed neighbors and explicit reset confirmation in one correction", async () => {
  const next = {
    ...original,
    id: "next",
    value: 125,
    recorded_at: "2026-12-10T05:00:00Z",
    note: "Nur lokal",
  };
  db.rpc.mockResolvedValueOnce({ status: 200, error: null, data: true });
  const corrected = { ...update, neighbors: { previous: null, next, confirmReset: true } };
  await manageReading("branch", original, corrected);
  expect(db.rpc).toHaveBeenCalledExactlyOnceWith(
    "tnc_manage_checked_reading",
    expect.objectContaining({
      p_id: "original",
      p_old_value: 123,
      p_value: 130.5,
      p_neighbors: {
        previous: null,
        next: { id: next.id, value: 125, recorded_at: next.recorded_at, unit: "kWh" },
        confirm_reset: true,
      },
    }),
  );
});

it.each([
  ["40001", "angrenzende", 400],
  ["40001", "angrenzende", 500],
  ["22003", "Zählerwechsel", 400],
] as const)(
  "never retries a rejected edit (%s) with the old write path",
  async (code, message, status) => {
    db.rpc.mockResolvedValueOnce({ status, error: { code }, data: null });
    const corrected = { ...update, neighbors: { previous: null, next: null, confirmReset: false } };
    await expect(manageReading("branch", original, corrected)).rejects.toThrow(message);
    expect(db.rpc).toHaveBeenCalledTimes(1);
    expect(db.maybeSingle).not.toHaveBeenCalled();
  },
);

it("binds the confirmation to the full database time even for imported rows", () => {
  const at = (recorded_at: string) => readingVersion({ ...original, recorded_at });
  expect(at("2026-12-01T05:00:00.123400Z")).toBe(at("2026-12-01T06:00:00.1234+01:00"));
  expect(at("2026-12-01T05:00:00.123400Z")).not.toBe(at("2026-12-01T05:00:00.123401Z"));
});

it.each([
  ["2026-11-30T22:59:59.999Z", "2026-11-30T23:00:00Z"],
  ["2026-06-30T21:59:59.999Z", "2026-06-30T22:00:00Z"],
  ["2026-12-31T22:59:59.999Z", "2026-12-31T23:00:00Z"],
])(
  "closes old entries and disallows moving readings across Berlin midnight %s",
  async (old, start) => {
    vi.setSystemTime(new Date(old));
    expect(readingTime(old).error).toBeNull();
    vi.setSystemTime(new Date(start));
    expect(readingTime(start).error).toBeNull();
    expect(readingTime(old).error).toContain("Monat abgeschlossen");
    const prior = { ...original, recorded_at: old };
    const current = { ...original, recorded_at: start };
    await expect(manageReading("branch", prior, null)).rejects.toThrow("Monat abgeschlossen");
    await expect(manageReading("branch", prior, { ...update, recordedAt: start })).rejects.toThrow(
      "Monat abgeschlossen",
    );
    await expect(manageReading("branch", current, { ...update, recordedAt: old })).rejects.toThrow(
      "Monat abgeschlossen",
    );
    expect(db.rpc).not.toHaveBeenCalled();
  },
);

it.each([update, null])(
  "shows a definite month rejection after a late correction or deletion",
  async (change) => {
    db.rpc.mockResolvedValueOnce({
      status: 500,
      error: { code: "P0001", message: "Monat abgeschlossen. Keine Änderungen." },
    });
    await expect(manageReading("branch", original, change)).rejects.toThrow("Monat abgeschlossen");
    expect(db.rpc).toHaveBeenCalledTimes(1);
    expect(db.maybeSingle).not.toHaveBeenCalled();
  },
);
