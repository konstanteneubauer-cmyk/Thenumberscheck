import { beforeEach, expect, it, vi } from "vitest";
import {
  resolveInitialCompanySetup,
  loadCompanySetup,
  removePlannedBranch,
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
    if (pathname.endsWith("/rpc/tnc_save_company_settings")) {
      if (
        concurrentUpdate ||
        (row?.updated_at ?? null) !== body.p_expected_updated_at ||
        company.name !== body.p_expected_name
      ) {
        return Response.json({ code: "40001" }, { status: 409 });
      }
      writes.push(...Object.keys(body.p_setup));
      row = {
        ...row,
        company_id: body.p_company_id,
        ...body.p_setup,
        updated_at: String(++revision),
      } as DbCompanySetupRow;
      return Response.json(row.updated_at);
    }
    if (pathname.endsWith("/rpc/tnc_register_branch")) {
      if (concurrentUpdate || (row?.updated_at ?? null) !== body.p_expected_updated_at) {
        return Response.json({ code: "40001" }, { status: 409 });
      }
      otherWrites.push(pathname);
      return Response.json({ id: "new", ...body.p_branch });
    }
    if (pathname.endsWith("/rpc/tnc_save_metrics")) {
      if (concurrentUpdate || (row?.updated_at ?? null) !== body.p_expected_updated_at) {
        return Response.json({ code: "40001" }, { status: 409 });
      }
      writes.push("metric_config");
      row = {
        ...row,
        company_id: body.p_company_id,
        metric_config: body.p_config,
        updated_at: String(++revision),
      } as DbCompanySetupRow;
      return Response.json(row.updated_at);
    }
    if (pathname.endsWith("/branches") && init?.method === "GET") return Response.json(sites);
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
    .filter(([url]) => String(url).endsWith("/rpc/tnc_save_metrics"))
    .flatMap(([, init]) => JSON.parse(String(init?.body)).p_materials);
  expect(materialUpdates).toMatchObject([
    { id: "m", active: false, isNew: false },
    { id: "m", active: true, isNew: false },
  ]);
  expect(otherWrites).toEqual([]);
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

it("commits new articles, price and activation together and can retry a rejected transaction", async () => {
  const snapshot = open();
  const config = {
    ...metrics,
    items: [
      { ...metrics.items[0]!, active: false },
      {
        id: "cup",
        name: "Kaffeebecher",
        unit: "Stück",
        group: "betriebsmittel" as const,
        active: true,
        tariff: { standard: "0,35", branches: {} },
      },
    ],
  };
  concurrentUpdate = true;
  await expect(saveCompanyStep3Complete(snapshot, config)).rejects.toThrow(conflict);
  expect(row?.metric_config).toEqual(metrics);
  expect(otherWrites).toEqual([]);
  expect(writes).toEqual([]);

  concurrentUpdate = false;
  const saved = await saveCompanyStep3Complete(snapshot, config, "betriebsmittel");
  const calls = request.mock.calls;
  expect(calls).toHaveLength(2);
  expect(calls.every(([url]) => String(url).endsWith("/rpc/tnc_save_metrics"))).toBe(true);
  const payload = JSON.parse(String(calls[1]![1]?.body));
  const cup = saved.metrics!.items[1]!;
  expect(cup.materialId).toMatch(/^[a-f0-9-]{36}$/);
  expect(payload).toMatchObject({
    p_company_id: "c",
    p_expected_updated_at: "1",
    p_complete: false,
    p_materials: [
      { id: "m", isNew: false, active: false },
      { id: cup.materialId, isNew: true, active: true, unit: "Stück" },
    ],
  });
  expect(payload.p_config.items[1]).toMatchObject({
    materialId: cup.materialId,
    tariff: { standard: "0,35" },
  });
  expect(saved.setupRevision).toEqual(row?.updated_at);
  expect(config.items[1]).not.toHaveProperty("materialId");
  expect(writes).toEqual(["metric_config"]);
});

it("does not fall back to separate writes after a failed material transaction", async () => {
  request.mockResolvedValueOnce(Response.json({ code: "42501" }, { status: 403 }));
  const items = [{ ...metrics.items[0]!, active: false }];
  await expect(saveCompanyStep3Complete(open(), { ...metrics, items })).rejects.toThrow(
    "Die Kennzahlen konnten nicht gespeichert werden.",
  );
  expect(request).toHaveBeenCalledTimes(1);
  expect(String(request.mock.calls[0]![0])).toContain("/rpc/tnc_save_metrics");
  expect(row?.metric_config).toEqual(metrics);
});

it("rejects duplicate material drafts irrespective of spaces and case", async () => {
  const items = [
    ...metrics.items,
    { ...metrics.items[0]!, id: "other", name: " SEIFE ", materialId: "" },
  ];
  await expect(saveCompanyStep3Complete(open(), { ...metrics, items })).rejects.toThrow(
    "bereits vorhanden",
  );
  expect(request).not.toHaveBeenCalled();
});

it("sends a rename and plan together without a separate name write on conflict", async () => {
  const state = open();
  const edit = {
    ...input,
    name: "Neuer Name",
    organization: { branches: state.branches, regions },
  };
  concurrentUpdate = true;
  await expect(saveCompanyStep1(state, edit)).rejects.toThrow(conflict);
  expect(request).toHaveBeenCalledOnce();
  const [url, init] = request.mock.calls[0]!;
  expect(String(url)).toContain("/rpc/tnc_save_company_settings");
  expect(JSON.parse(String(init?.body))).toMatchObject({
    p_company_id: "c",
    p_expected_name: "Test",
    p_expected_updated_at: "1",
    p_name: "Neuer Name",
    p_setup: { branch_drafts: { drafts: [], regions } },
  });
  expect(writes).toEqual([]);
  expect(otherWrites).toEqual([]);
  concurrentUpdate = false;
  const saved = await saveCompanyStep1(state, edit);
  expect(saved).toMatchObject({ companyName: "Neuer Name", regions, setupRevision: "2" });
});

it("removes a planned location including its regional link and never an existing one", async () => {
  row = {
    ...row!,
    planned_branch_count: 3,
    branch_drafts: {
      drafts: [{ id: "draft-3", name: "Süd" }],
      regions: [{ name: "Harz", branchIds: ["Nord", "draft-3"] }],
    },
  };
  const state = open();
  await expect(removePlannedBranch(state, "Nord")).rejects.toThrow(conflict);
  expect(request).not.toHaveBeenCalled();
  await removePlannedBranch(state, "draft-3");
  const fresh = open();
  expect(fresh.plannedBranchCount).toBe(2);
  expect(fresh.branches.map((b) => b.id)).toEqual(["Nord", "West"]);
  expect(fresh.regions).toEqual([{ name: "Harz", branchIds: ["Nord"] }]);
  await expect(removePlannedBranch(state, "draft-3")).rejects.toThrow(conflict);
});

it("checks for newly saved sites even without a new setup revision before shrinking either plan", async () => {
  row = {
    ...row!,
    planned_branch_count: 3,
    branch_drafts: {
      drafts: [{ id: "draft-3" }],
      regions: [{ name: "Harz", branchIds: ["Nord", "draft-3"] }],
    },
  };
  const stale = open();
  const saved = [...sites, { id: "draft-3" }];
  request.mockResolvedValueOnce(Response.json(saved));
  await expect(removePlannedBranch(stale, "draft-3")).rejects.toThrow(conflict);
  request.mockResolvedValueOnce(Response.json(saved));
  await expect(saveCompanyStep1(stale, input)).rejects.toThrow(conflict);
  expect(writes).toEqual([]);
  expect(open().regions).toEqual(stale.regions);
});

it("refuses fewer sites than already saved even during onboarding with no regional managers", async () => {
  const state = { ...open(), setupCompleted: false, useRegionalManagers: false };
  await expect(
    saveCompanyStep1(state, { ...input, plannedBranchCount: 1, useRegionalManagers: false }),
  ).rejects.toThrow(/bereits erfassten Standorte/);
  expect(request).not.toHaveBeenCalled();
});

it("rejects a registration if the plan changes after the preliminary check without falling back to insert", async () => {
  const state = open();
  const draft = { ...state.branches[0]!, id: "planned", name: "Ost", persisted: false };
  concurrentUpdate = true;
  await expect(saveCompanyBranch(state, draft)).rejects.toThrow(conflict);
  expect(request).toHaveBeenCalledTimes(2);
  expect(String(request.mock.calls[1]![0])).toContain("/rpc/tnc_register_branch");
  expect(otherWrites).toEqual([]);
});

it("uses a null revision and lets the server assign the ID when there is no setup or UUID", async () => {
  row = null;
  const state = { ...open(), industry: input.industry };
  const draft = { ...state.branches[0]!, id: "planned", name: "Ost", persisted: false };
  const saved = await saveCompanyBranch(state, draft);
  const payload = JSON.parse(String(request.mock.calls[1]![1]?.body));
  expect(payload.p_expected_updated_at).toBeNull();
  expect(payload.p_branch).not.toHaveProperty("id");
  expect(saved).toMatchObject({ name: "Ost", id: "new", persisted: true });
});

it("reports a conflict if the plan guard rejects removal after a concurrent registration", async () => {
  row = { ...row!, planned_branch_count: 3 };
  const state = open();
  request
    .mockResolvedValueOnce(Response.json(sites))
    .mockResolvedValueOnce(Response.json({ code: "40001" }, { status: 409 }));
  await expect(removePlannedBranch(state, state.branches[2]!.id)).rejects.toThrow(conflict);
  expect(row.planned_branch_count).toBe(3);
  expect(request.mock.calls[1]![1]?.method).toBe("PATCH");
});

it("refuses even deactivated duplicate drafts on partial and full saves without blocking other sections", async () => {
  const snapshot = open();
  const draft = {
    ...metrics,
    items: [
      ...metrics.items,
      {
        id: "inactive",
        name: " SEIFE ",
        group: "zusatz" as const,
        unit: "flaschen",
        active: false,
        custom: true,
      },
    ],
  };
  await expect(saveCompanyStep3Complete(snapshot, draft, "zusatz")).rejects.toThrow(
    "bereits vorhanden",
  );
  await expect(saveCompanyStep3Complete(snapshot, draft)).rejects.toThrow("bereits vorhanden");
  expect(request).not.toHaveBeenCalled();
  await saveCompanyStep3Complete(snapshot, { ...draft, readingWeekday: 3 }, "readingWeekday");
  expect(row?.metric_config).toMatchObject({ readingWeekday: 3, items: metrics.items });
});

it.each(["", "m"])(
  "recovers a duplicate suggestion (%s) and keeps one binding, tariff and weekday on reload",
  async (id) => {
    const tariff = { standard: "5,99", branches: { Nord: "4,99" } };
    const existing = { ...metrics.items[0]!, tariff, group: "zusatz" as const };
    const duplicate = {
      ...metrics.items[0]!,
      id: "suggestion",
      materialId: id,
      active: false,
      tariff: { standard: "", branches: {} },
    };
    row = { ...row!, metric_config: { ...metrics, items: [duplicate, existing] } };
    const reload = () =>
      resolveInitialCompanySetup(company, row, sites, [
        { id: "m", name: existing.name, company_id: company.id, unit: existing.unit, active: true },
      ]);
    const snapshot = reload();
    expect(snapshot.metrics?.items).toEqual([existing]);
    await saveCompanyStep3Complete(
      snapshot,
      { ...snapshot.metrics!, readingWeekday: 3 },
      "readingWeekday",
    );
    expect(reload().metrics).toMatchObject({ items: [existing], readingWeekday: 3 });
    expect(request).toHaveBeenCalledOnce();
    expect(request.mock.calls[0]?.[1]?.method).toEqual("PATCH");
  },
);

it("persists acceptance of industry suggestions only with the additional articles", async () => {
  row = { ...row!, industry: "Fitnessstudio" };
  const suggestions = {
    ...metrics,
    industry: "Fitnessstudio",
    items: [{ id: "shake", name: "Shakes", unit: "Stück", group: "zusatz" as const, active: true }],
  };
  await saveCompanyStep3Complete(open(), suggestions, "strom");
  expect(open().metrics?.industry).toBe(input.industry);
  await saveCompanyStep3Complete(open(), suggestions, "zusatz");
  expect(open().metrics).toMatchObject({
    industry: "Fitnessstudio",
    items: [metrics.items[0], { name: "Shakes", materialId: expect.any(String) }],
  });
});

it("removes the region losing its last planned site when necessary, preserving assigned regions", async () => {
  row = {
    ...row!,
    planned_branch_count: 3,
    branch_drafts: {
      drafts: [{ id: "draft", name: "Süd" }],
      regions: [{ name: "Leer", branchIds: ["draft"] }, ...regions],
    },
  };
  const saved = await removePlannedBranch(open(), "draft");
  expect(saved.regions).toEqual(regions);
  expect(open().regions).toEqual(regions);
  const renamed = await saveCompanyStep1(open(), { ...input, name: "Neuer Name" });
  expect(renamed.regions).toEqual(regions);
  expect(renamed.companyName).toBe("Neuer Name");
});

it("loads every page of branches and materials before deriving plans and regional memberships", async () => {
  const count = 1001;
  row!.planned_branch_count = count;
  row!.branch_drafts = { drafts: [], regions: [{ name: "Harz", branchIds: ["b1000"] }] };
  const pagedSites = Array.from({ length: count }, (_, index) => ({
    ...sites[0],
    id: "b" + index,
  }));
  const pagedMaterials = Array.from({ length: count }, (_, index) => ({
    ...metrics.items[0],
    id: "m" + index,
    name: "Artikel " + index,
    company_id: company.id,
  }));
  request.mockImplementation(async (url) => {
    const { pathname, searchParams } = new URL(String(url));
    if (pathname.endsWith("/companies")) return Response.json(company);
    if (pathname.endsWith("/company_setup")) return Response.json([row]);
    const data = pathname.endsWith("/branches") ? pagedSites : pagedMaterials;
    const offset = Number(searchParams.get("offset") ?? 0);
    const limit = Math.min(1000, Number(searchParams.get("limit") ?? 1000));
    return Response.json(data.slice(offset, offset + limit));
  });
  const result = await loadCompanySetup(company.id, company.name);
  expect(result.branches.filter((branch) => branch.persisted)).toHaveLength(count);
  expect(result.regions?.[0]?.branchIds).toEqual(["b1000"]);
  expect(result.metrics?.items.at(-1)?.materialId).toBe("m1000");
});

it("never charges the bottle price for a conflicting litre unit when joining stored settings", () => {
  const before = { standard: "4,99", branches: { West: "6,49" } };
  const other = { standard: "2,99", branches: {} };
  const materials = [
    { id: "m", company_id: company.id, name: "Seife", unit: "Liter", active: true },
  ];
  row!.metric_config = { ...metrics, items: [{ ...metrics.items[0], tariff: before }] };
  const getItem = () =>
    resolveInitialCompanySetup(company, row, sites, materials).metrics!.items[0]!;
  expect(getItem().tariff).toBeUndefined();
  expect(getItem().pastPrices?.["Flaschen"]).toEqual(before);
  row!.metric_config = {
    ...metrics,
    items: [{ ...metrics.items[0], tariff: before, pastPrices: { Liter: other } }],
  };
  expect(getItem().tariff).toEqual(other);
});
