import { beforeEach, expect, it, vi } from "vitest";
import {
  resolveInitialCompanySetup,
  saveBranchSettings,
  saveCompanyBranch,
  saveCompanyStep1,
  saveCompanyStep2Complete,
  saveCompanyStep2Draft,
  saveCompanyStep3Complete,
  type CompanySetupMetricConfig,
  type DbCompanySetupRow,
} from "@/lib/company-setup";

// Exercise the actual PostgREST query filters, with every request kept in memory.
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
const input = {
  name: company.name,
  industry: "Restaurant / Gastronomie",
  plannedBranchCount: 2,
  useRegionalManagers: true,
  useBranchManagers: false,
};
const metrics: CompanySetupMetricConfig = {
  industry: input.industry,
  groups: { strom: true, wasser: true, betriebsmittel: true, zusatz: true },
  readingWeekday: 1,
  items: [
    {
      id: "s",
      group: "betriebsmittel",
      active: true,
      materialId: "m",
      name: "Seife",
      unit: "Flaschen",
    },
  ],
};
const sites = ["Nord", "West"].map((id) => ({
  id,
  name: id,
  city: "Thale",
  company_id: company.id,
  area_sqm: 100,
  capacity_counts: { seats: 20 },
}));
const regions = [
  { name: "Harz 1", branchIds: ["West"] },
  { name: "Harz 2", branchIds: ["Nord"] },
];
let row: DbCompanySetupRow | null;
let writes: string[];
let otherWrites: string[];
let concurrentUpdate: boolean;

beforeEach(() => {
  request.mockClear();
  writes = [];
  otherWrites = [];
  concurrentUpdate = false;
  let revision = 1;
  row = {
    company_id: company.id,
    industry: input.industry,
    planned_branch_count: 2,
    use_regional_managers: true,
    use_branch_managers: false,
    other_capacity_label: "",
    branch_drafts: { drafts: [], regions: [{ name: "Harz", branchIds: ["Nord", "West"] }] },
    metric_config: metrics,
    updated_at: "1",
    current_step: 3,
    setup_completed: true,
  };
  request.mockImplementation(async (url, init) => {
    const { pathname, searchParams } = new URL(String(url));
    const body = JSON.parse(String(init?.body ?? "{}"));
    if (!pathname.endsWith("/company_setup")) {
      otherWrites.push(pathname);
      return Response.json({ id: "new", ...body });
    }
    if (init?.method === "GET") return Response.json(row ? [row] : []);
    if (init?.method === "POST") {
      if (row) return Response.json({ code: "23505" }, { status: 409 });
    } else {
      if (concurrentUpdate && row) row = { ...row, updated_at: "other" };
      if (
        !row ||
        searchParams.get("company_id") !== "eq.c" ||
        searchParams.get("updated_at") !== "eq." + row.updated_at
      )
        return Response.json([]);
    }
    writes.push(...Object.keys(body));
    row = { ...row, ...body, updated_at: String(++revision) };
    return Response.json([row]);
  });
});

const open = () => resolveInitialCompanySetup(company, row, sites, []);
const conflict = /zwischenzeitlich geändert/;

it("protects new region assignments from stale full and partial saves before any material write", async () => {
  const a = open(),
    b = open();
  await saveCompanyStep1(a, { ...input, organization: { branches: a.branches, regions } });
  const changed = {
    ...metrics,
    readingWeekday: 5,
    items: [
      { ...metrics.items[0]!, active: false },
      { ...metrics.items[0]!, materialId: "", name: "Becher" },
    ],
  };
  await expect(saveCompanyStep3Complete(b, changed)).rejects.toThrow(conflict);
  await expect(saveCompanyStep3Complete(b, changed, "betriebsmittel")).rejects.toThrow(conflict);
  expect(otherWrites).toEqual([]);
  expect(row?.branch_drafts).toEqual({ drafts: [], regions });
  expect(row?.metric_config).toEqual(metrics);
});

it("retains the editor's own revisions and guards both partial and full saves of newer prices", async () => {
  const old = open();
  const prices = { strom: { standard: "0,39", branches: {} } };
  const partial = await saveCompanyStep3Complete(
    old,
    { ...metrics, readingWeekday: 3, prices },
    "strom",
  );
  expect(partial.metrics?.readingWeekday).toBe(1);
  const next = await saveCompanyStep3Complete(partial, { ...partial.metrics!, readingWeekday: 3 });
  expect(next.setupRevision).toBe(row?.updated_at);
  expect(writes).toEqual(["metric_config", "metric_config"]);
  expect(otherWrites).toEqual([]);
  await expect(saveCompanyStep3Complete(old, metrics, "strom")).rejects.toThrow(conflict);
  await expect(saveCompanyStep3Complete(old, metrics)).rejects.toThrow(conflict);
  expect(row?.metric_config).toMatchObject({ prices, readingWeekday: 3 });
});

it("rejects a race after the preliminary version check", async () => {
  concurrentUpdate = true;
  await expect(saveCompanyStep3Complete(open(), { ...metrics, readingWeekday: 3 })).rejects.toThrow(
    conflict,
  );
  expect(writes).toEqual([]);
});

it("updates the material when a group is disabled and then re-enabled in the same editor", async () => {
  const disabled = await saveCompanyStep3Complete(open(), {
    ...metrics,
    groups: { ...metrics.groups, betriebsmittel: false },
  });
  await saveCompanyStep3Complete(disabled, metrics, "betriebsmittel");
  const materialUpdates = request.mock.calls
    .filter(([url]) => String(url).includes("/materials?"))
    .map(([, init]) => JSON.parse(String(init?.body)));
  expect(materialUpdates).toEqual([{ active: false }, { active: true }]);
});

it("protects the same plan when saving stale company and location settings", async () => {
  const old = open();
  const revision = await saveBranchSettings(old, 3, "");
  expect(await saveBranchSettings({ ...old, setupRevision: revision }, 4, "")).toBe(
    row?.updated_at,
  );
  await expect(saveCompanyStep1(old, { ...input, name: "Alt" })).rejects.toThrow(conflict);
  await expect(saveCompanyStep2Draft(old, old.branches, "", 2)).rejects.toThrow(conflict);
  await expect(saveCompanyStep2Complete(old, old.branches, "")).rejects.toThrow(conflict);
  await expect(saveCompanyBranch(old, old.branches[0]!)).rejects.toThrow(conflict);
  await expect(saveBranchSettings(old, 3, "")).rejects.toThrow(conflict);
  expect(writes).toEqual(["planned_branch_count", "planned_branch_count"]);
  expect(otherWrites).toEqual([]);
});

it("creates the setup once and carries its revision through drafts, branches and completion", async () => {
  row = null;
  const initial = resolveInitialCompanySetup(company, null, [], []);
  const first = await saveCompanyStep1(initial, { ...input, plannedBranchCount: 1 });
  await expect(saveCompanyStep1(initial, input)).rejects.toThrow(conflict);
  const location = {
    ...first.branches[0]!,
    name: "Nord",
    city: "Thale",
    area: "100",
    counts: { seats: "20" },
  };
  const draft = await saveCompanyStep2Draft(first, [location], "", 1);
  const second = await saveCompanyStep2Complete(draft, draft.branches, "");
  const done = await saveCompanyStep3Complete(second, { ...metrics, items: [] });
  expect(done.setupCompleted).toBe(true);
  expect(done.branches[0]?.persisted).toBe(true);
  expect(row).toMatchObject({
    setup_completed: true,
    current_step: 3,
    updated_at: done.setupRevision,
  });
});
