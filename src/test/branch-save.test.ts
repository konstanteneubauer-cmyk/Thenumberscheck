import { beforeEach, describe, expect, it, vi } from "vitest";
import { validateBranchInput } from "@/lib/account-auth";
import {
  resolveInitialCompanySetup,
  saveCompanyBranch,
  saveCompanyStep1,
  saveCompanyStep2Complete,
  saveCompanyStep2Draft,
  serializeCapacityCounts,
  type DbBranchRow,
} from "@/lib/company-setup";
import { branchNumberInput, toNumber, validateBranch } from "@/lib/setup";

const { request } = vi.hoisted(() => ({ request: vi.fn<typeof fetch>() }));
vi.mock("@/integrations/supabase/client", async () => {
  const { createClient } = await import("@supabase/supabase-js");
  return {
    supabase: createClient("https://setup.invalid", "test", {
      global: { fetch: request },
      auth: { persistSession: false, autoRefreshToken: false },
    }),
  };
});

const company = { id: "c", name: "Test" };
const industry = "Restaurant / Gastronomie";
const setup = {
  company_id: company.id,
  industry,
  planned_branch_count: 1,
  use_regional_managers: false,
  use_branch_managers: false,
  other_capacity_label: "",
  updated_at: "revision",
  branch_drafts: [],
  metric_config: null,
  current_step: 3,
  setup_completed: true,
};

let row: DbBranchRow;
let failOnce: string | null;
const open = () => resolveInitialCompanySetup(company, setup, [structuredClone(row)], []);
beforeEach(() => {
  failOnce = null;
  row = {
    id: "b",
    company_id: company.id,
    name: "West",
    city: "Thale",
    postal_code: null,
    area_sqm: 100,
    capacity_counts: { seats: 20, staff: 3 },
  };
  request.mockReset().mockImplementation(async (url, init) => {
    const { pathname, searchParams } = new URL(String(url));
    if (failOnce === `${init?.method} ${pathname.split("/").pop()}`) {
      failOnce = null;
      return Response.json({ message: "Failed write" }, { status: 400 });
    }
    if (pathname.endsWith("/rpc/tnc_save_company_settings")) return Response.json(setup.updated_at);
    if (pathname.endsWith("/company_setup"))
      return Response.json([{ updated_at: setup.updated_at }]);
    if (pathname.endsWith("/rpc/tnc_register_branch")) {
      const body = JSON.parse(String(init?.body));
      row = { ...row, ...body.p_branch };
      return Response.json(row);
    }
    if (!pathname.endsWith("/branches") || init?.method === "POST")
      throw new Error("Unexpected request");
    if (init?.method === "PATCH") {
      // Only enforce filters actually sent by the client, as PostgREST would.
      for (const [field, filter] of searchParams) {
        if (field === "select") continue;
        const value = row[field as keyof DbBranchRow];
        const expected = field === "capacity_counts" ? JSON.stringify(value) : value;
        if (filter !== (expected == null ? "is.null" : "eq." + expected)) return Response.json([]);
      }
    }
    row = { ...row, ...JSON.parse(String(init?.body)) };
    return Response.json([row]);
  });
});

describe("branch edits", () => {
  it.each([
    { area_sqm: 140 },
    { city: "Quedlinburg" },
    { postal_code: "06502" },
    { capacity_counts: { seats: 20, staff: 7 } },
  ])("detects a concurrent change of %o in the branch write", async (change) => {
    const stale = open();
    const newer = { ...row, ...change };
    row = newer;
    await expect(
      saveCompanyBranch(stale, { ...stale.branches[0]!, counts: { seats: "26", staff: "3" } }),
    ).rejects.toThrow(/zwischenzeitlich/);
    expect(row).toEqual(newer);
  });

  it("updates the baseline after each save and never uses an auto-filled postcode as the original", async () => {
    const state = open();
    const b = state.branches[0]!;
    expect(b.postalCode).toBe("06502");
    const saved = await saveCompanyBranch(state, {
      ...b,
      area: "1.000",
      counts: { seats: "2.000" },
    });
    expect(row).toMatchObject({
      area_sqm: 1000,
      capacity_counts: { seats: 2000 },
      postal_code: "06502",
    });
    await saveCompanyBranch(state, { ...saved, area: "1.100,5" });
    expect(row.area_sqm).toBe(1100.5);
    await expect(saveCompanyBranch(state, b)).rejects.toThrow(/zwischenzeitlich/);
    expect(row.area_sqm).toBe(1100.5);
  });

  it("preserves nullable original values and raw JSON across the company and setup screens", async () => {
    row = { ...row, city: null, area_sqm: null, capacity_counts: { seats: "20" } };
    const state = await saveCompanyStep1(open(), {
      name: company.name,
      industry,
      plannedBranchCount: 1,
      useRegionalManagers: false,
      useBranchManagers: false,
    });
    const updated = { ...state.branches[0]!, city: "Thale", area: "1,234" };
    await saveCompanyStep2Complete(state, [updated], "");
    expect(row.area_sqm).toBe(1.234);
    const fresh = open();
    await saveCompanyBranch(fresh, { ...fresh.branches[0]!, counts: { seats: "23" } });
    expect(row).toMatchObject({ area_sqm: 1.234, capacity_counts: { seats: 23 } });
  });

  it("protects new branches as soon as the first insert succeeds", async () => {
    const state = resolveInitialCompanySetup(company, setup, [], []);
    const added = await saveCompanyBranch(state, {
      ...state.branches[0]!,
      name: "Ost",
      city: "Thale",
      area: "80,5",
      counts: { seats: "50" },
    });
    expect(added.persisted).toBe(true);
    const [url, options] = request.mock.calls[1]!;
    expect(String(url)).toContain("/rpc/tnc_register_branch");
    expect(JSON.parse(String(options?.body))).toMatchObject({
      p_company_id: company.id,
      p_expected_updated_at: setup.updated_at,
      p_branch: {
        id: state.branches[0]!.id,
        name: "Ost",
        city: "Thale",
        area_sqm: 80.5,
        capacity_counts: { seats: 50 },
      },
    });
    await saveCompanyBranch(state, { ...added, area: "2.500" });
    expect(row.area_sqm).toBe(2500);
  });

  it("can retry a failed second branch in the wizard without losing the first update", async () => {
    const state = { ...open(), setupCompleted: false, plannedBranchCount: 2 };
    const first = { ...state.branches[0]!, area: "150" };
    const second = {
      ...first,
      name: "Nord",
      id: "00000000-0000-4000-8000-000000000001",
      persisted: false,
    };
    let cards = [first, second];
    failOnce = "POST tnc_register_branch";
    await expect(
      saveCompanyStep2Complete(state, cards, "", (next) => {
        cards = next;
      }),
    ).rejects.toThrow(/Nord/);
    expect(cards[0]!.original?.area_sqm).toBe(150);
    expect(cards[1]).toEqual(second);
    const saved = await saveCompanyStep2Complete(state, cards, "");
    expect(saved.branches.map((branch) => branch.name)).toEqual(["West", "Nord"]);
  });

  it("keeps inserted IDs when the final setup write fails and avoids a duplicate insert", async () => {
    const state = { ...open(), setupCompleted: false };
    let cards = [{ ...state.branches[0]!, id: "temporary", persisted: false }];
    failOnce = "PATCH company_setup";
    await expect(
      saveCompanyStep2Complete(state, cards, "", (next) => {
        cards = next;
      }),
    ).rejects.toThrow(/Einrichtungsstand/);
    expect(cards[0]).toMatchObject({ persisted: true, id: "b" });
    await saveCompanyStep2Complete(state, cards, "");
    expect(request.mock.calls.filter(([, init]) => init?.method === "POST")).toHaveLength(1);
  });
});

describe("branch numbers", () => {
  it.each([
    ["1.000", 1000],
    ["25.400,75", 25400.75],
    ["1.000.000", 1000000],
    ["123.5", 123.5],
    ["0.125", 0.125],
    ["1,234", 1.234],
  ] as const)("reads %s consistently in all area fields", (raw, expected) => {
    expect(toNumber(raw)).toBe(expected);
    expect(validateBranchInput("Nord", "Thale", raw)).toEqual({ areaValue: expected });
    expect(toNumber(branchNumberInput(expected))).toBe(expected);
  });

  it.each(["2.5.0", "1.000.10", "1,000.00", "1e2", "0x100", "-10"])(
    "rejects malformed or invalid site values %s",
    async (raw) => {
      const state = open();
      const site = { ...state.branches[0]!, area: raw, counts: { seats: raw } };
      expect(validateBranch(site, industry)).toMatchObject({
        area: expect.any(String),
        seats: expect.any(String),
      });
      await expect(saveCompanyBranch(state, site)).rejects.toThrow();
      expect(request.mock.calls.some(([, init]) => init?.method === "PATCH")).toBe(false);
    },
  );

  it("only accepts whole capacities", () => {
    row.capacity_counts = { seats: 1.234 };
    const invalid = open().branches[0]!;
    expect(invalid.counts["seats"]).toBe("1,234");
    expect(validateBranch(invalid, industry)["seats"]).toBeTruthy();
    expect(serializeCapacityCounts({ seats: "1.500", staff: "1,25" }, industry)).toEqual({
      seats: 1500,
    });
  });
});

it("does not discard a previously saved location when saving remaining drafts", async () => {
  const state = { ...open(), setupCompleted: false, plannedBranchCount: 2 };
  const edited = { ...state.branches[0]!, area: "777" };
  const draft = { ...edited, persisted: false, id: "draft", name: "", area: "" };
  const result = await saveCompanyStep2Draft(state, [edited, draft], "", 2);
  expect(row.area_sqm).toBe(777);
  expect(result.branches[0]?.original?.area_sqm).toBe(777);
  expect(result.branches[1]).toEqual(draft);
  expect(open().branches[0]?.area).toBe("777");
  await expect(saveCompanyStep2Draft(state, [edited], "", 1)).rejects.toThrow(/zwischenzeitlich/);
});

it("keeps a restaurant's capacity while editing a fitness studio and clearing staff", async () => {
  const state = { ...open(), industry: "Fitnessstudio" };
  const saved = await saveCompanyBranch(state, {
    ...state.branches[0]!,
    counts: { members: "410", staff: "" },
  });
  expect(saved.counts).toEqual({ seats: "20", members: "410" });
  expect(open().branches[0]?.counts).toEqual(saved.counts);
});

it("retains a draft's previous capacity on its first save after changing industry", async () => {
  const state = resolveInitialCompanySetup(
    company,
    {
      ...setup,
      industry: "Fitnessstudio",
      branch_drafts: [
        { id: "b", name: "West", city: "Thale", area: "100", counts: { seats: "21" } },
      ],
    },
    [],
    [],
  );
  const draft = state.branches[0]!;
  await saveCompanyBranch(state, { ...draft, counts: { ...draft.counts, members: "410" } });
  expect(row.capacity_counts).toEqual({ seats: 21, members: 410 });
  expect(open().branches[0]?.counts).toEqual({ seats: "21", members: "410" });
});
