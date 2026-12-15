import { afterEach, beforeEach, expect, it, vi } from "vitest";
import {
  observedReadings,
  readingNeighbors,
  saveReaderReading,
  type ReadingInput,
} from "@/lib/reader-workspace";

type Meter = {
  id: string;
  value: number;
  recorded_at: string;
  created_at: string;
  unit: string;
  branch_id: string;
  reading_type: string;
  material_id: string | null;
};

const db = vi.hoisted(() => ({ rows: [] as Meter[], rpc: vi.fn() }));
vi.mock("@/lib/reading-changes", () => ({ notifyReadingChange: vi.fn() }));
vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    rpc: db.rpc,
    from() {
      let rows = db.rows;
      return {
        select() {
          return this;
        },
        in(key: keyof Meter, ids: string[]) {
          rows = rows.filter((r) => ids.includes(String(r[key])));
          return this;
        },
        eq(key: keyof Meter, val: string) {
          rows = rows.filter((r) => r[key] === val);
          return this;
        },
        lte(key: "recorded_at", t: string) {
          rows = rows.filter((r) => Date.parse(r[key]) <= Date.parse(t));
          return this;
        },
        gt(key: "recorded_at", t: string) {
          rows = rows.filter((r) => Date.parse(r[key]) > Date.parse(t));
          return this;
        },
        order(key: keyof Meter, opts: { ascending: boolean }) {
          if (key !== "id") {
            rows = [...rows].sort(
              (a, b) => String(a[key]).localeCompare(String(b[key])) * (opts.ascending ? 1 : -1),
            );
          }
          return this;
        },
        limit() {
          return this;
        },
        async maybeSingle() {
          return { data: rows[0] ?? null, error: null };
        },
      };
    },
  },
}));

const previous: Meter = {
  id: "14th",
  value: 1500,
  recorded_at: "2026-12-14T05:00:00Z",
  created_at: "2026-12-14T06:00:00Z",
  unit: "kWh",
  branch_id: "A",
  reading_type: "strom",
  material_id: null,
};
const older = {
  ...previous,
  id: "7th",
  value: 1000,
  recorded_at: "2026-12-07T05:00:00Z",
  created_at: "2026-12-14T08:00:00Z",
};
const input: ReadingInput = {
  branchId: "A",
  readingType: "strom",
  value: "1.675,33",
  materialId: null,
  recordedAt: "2026-12-15T05:00:00Z",
  unit: "kWh",
  note: "",
};

beforeEach(() => {
  vi.clearAllMocks();
  vi.setSystemTime(new Date("2026-12-15T12:00:00Z"));
  db.rows = [previous, older];
  db.rpc.mockImplementation(async (_name, payload) => ({
    status: 200,
    data: payload.p_reading.id,
    error: null,
  }));
});
afterEach(() => vi.useRealTimers());

it("checks chronological order even when an older reading was entered last", async () => {
  const rows = await readingNeighbors("A", "strom", null, input.recordedAt);
  expect(rows).toEqual({ previous, next: null });
  const captured = { ...input, ...observedReadings(rows) };
  db.rows = [{ ...previous, value: 1767.9 }, older];
  await expect(saveReaderReading(captured)).rejects.toThrow("geändert");
  expect(db.rpc).not.toHaveBeenCalled();
  db.rows = [previous, older];
  await saveReaderReading(captured);
  expect(db.rpc).toHaveBeenCalledWith("tnc_insert_checked_reading", {
    p_previous: expect.objectContaining({ id: "14th", value: 1500 }),
    p_reading: expect.objectContaining({
      value: 1675.33,
      expected_next: null,
      confirm_reset: false,
    }),
  });
});

it("checks both chronological neighbors for a backfill, even before an additional later row", async () => {
  db.rows.push({ ...previous, id: "15th", recorded_at: input.recordedAt, value: 1675 });
  const recordedAt = "2026-12-10T05:00:00Z";
  const rows = await readingNeighbors("A", "strom", null, recordedAt);
  expect(rows).toEqual({ previous: older, next: previous });
  const capture = { ...input, recordedAt, ...observedReadings(rows), value: "1200" };
  await saveReaderReading(capture);
  expect(db.rpc).toHaveBeenCalledWith("tnc_insert_checked_reading", {
    p_previous: expect.objectContaining({ id: "7th" }),
    p_reading: expect.objectContaining({
      expected_next: {
        id: previous.id,
        value: 1500,
        unit: "kWh",
        recorded_at: previous.recorded_at,
      },
      confirm_reset: false,
    }),
  });
  db.rows[0] = { ...previous, value: 1250 };
  await expect(saveReaderReading(capture)).rejects.toThrow("geändert");
  expect(db.rpc).toHaveBeenCalledTimes(1);
});

it.each(["04:59", "05:01"])(
  "detects an intervening submission one minute away (%s)",
  async (hour) => {
    const captured = {
      ...input,
      ...observedReadings(await readingNeighbors("A", "strom", null, input.recordedAt)),
    };
    db.rows.push({
      ...previous,
      id: "other",
      value: 1666,
      recorded_at: "2026-12-15T" + hour + ":00Z",
    });
    await expect(saveReaderReading(captured)).rejects.toThrow("geändert");
    expect(db.rpc).not.toHaveBeenCalled();
  },
);

it("accepts independent submissions for distinct meters, locations and articles", async () => {
  db.rows = [];
  await Promise.all(
    [
      input,
      { ...input, readingType: "wasser" as const, unit: "m³" },
      { ...input, branchId: "B" },
      ...["soap", "paper"].map((materialId) => ({
        ...input,
        readingType: "betriebsmittel" as const,
        unit: "Stück",
        value: "15",
        materialId,
      })),
    ].map((row) => saveReaderReading({ ...row, ...observedReadings() })),
  );
  expect(new Set(db.rpc.mock.calls.map(([, args]) => args.p_reading.id)).size).toBe(5);
});

it.each([
  { recordedAt: input.recordedAt, value: "150" },
  { recordedAt: "2026-12-10T05:00:00Z", value: "1800" },
  { recordedAt: "2026-12-05T05:00:00Z", value: "1250" },
])("requires explicit confirmation when a meter decreases on either side (%j)", async (entry) => {
  const rows = await readingNeighbors("A", "strom", null, entry.recordedAt);
  const captured = { ...input, ...entry, ...observedReadings(rows) };
  await expect(saveReaderReading(captured)).rejects.toThrow("Zählerwechsel");
  expect(db.rpc).not.toHaveBeenCalled();
  await saveReaderReading({ ...captured, confirmReset: true });
  expect(db.rpc.mock.calls[0]?.[1].p_reading.confirm_reset).toBe(true);
});

it("allows falling stock levels without a meter reset", async () => {
  db.rows = [{ ...previous, unit: "Liter", reading_type: "betriebsmittel", material_id: "soap" }];
  const rows = await readingNeighbors("A", "betriebsmittel", "soap", input.recordedAt);
  await saveReaderReading({
    ...input,
    readingType: "betriebsmittel",
    materialId: "soap",
    value: "35",
    unit: "Liter",
    ...observedReadings(rows),
  });
  expect(db.rpc.mock.calls[0]?.[1].p_reading.confirm_reset).toBe(false);
});
