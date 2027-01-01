import { cleaningIndustry, cleaningSite, storedCleaningSite } from "./cleaning-sites";
import { readDistricts, type TariffDistricts } from "./verivox-district";
import { setupRows, setupConflict } from "./company-rows";
import { tariffSchema, utilityPricesSchema, type UtilityPrices } from "./utility-prices";
import { postalOptions, resolvedPostalCode } from "./postal-codes";
import { materialPriceUnit } from "./material-unit";
import { supabase } from "@/integrations/supabase/client";
import type { Database, Json, TablesUpdate } from "@/integrations/supabase/types";
import { industries } from "./demo";
import { fitRegionPlan, normalizeRegions, type CompanyRegion } from "./company-regions";
import {
  branchNumberInput,
  changeMaterialUnit,
  defaultMetrics,
  denominatorsFor,
  emptyBranch,
  toNumber,
  validateBranch,
  validateBranches,
  validateMetrics,
  type BranchDraft,
  type MetricGroup,
  type MetricItem,
} from "./setup";

export type CompanySetupBranch = BranchDraft & {
  persisted: boolean;
  postalCode?: string;
  // Preserve the exact stored values independently of edits and automatic PLZ suggestions.
  original?: Pick<DbBranchRow, "city" | "postal_code" | "area_sqm" | "capacity_counts">;
};

export type CompanySetupMetricItem = MetricItem & {
  materialId?: string;
};

export type CompanySetupMetricConfig = {
  /** ISO weekday, Monday = 1. Older company configurations default to Monday. */
  readingWeekday?: number;
  prices?: UtilityPrices;
  tariffDistricts?: TariffDistricts;
  industry: string;
  groups: Record<MetricGroup, boolean>;
  items: CompanySetupMetricItem[];
};

export type CompanySetupState = {
  companyId: string;
  companyName: string;
  industry: string;
  plannedBranchCount: number | null;
  useRegionalManagers: boolean;
  regions?: CompanyRegion[];
  setupRevision?: string | undefined;
  useBranchManagers: boolean;
  otherCapacityLabel: string;
  branches: CompanySetupBranch[];
  metrics: CompanySetupMetricConfig | null;
  currentStep: 1 | 2 | 3;
  setupCompleted: boolean;
  hasSavedSetupRow: boolean;
};

export type DbCompanyRow = {
  id: string;
  name: string;
};

export type DbBranchRow = {
  id: string;
  company_id: string;
  name: string;
  city: string | null;
  postal_code?: string | null;
  area_sqm: number | null;
  capacity_counts?: unknown;
  created_at?: string | null;
};

export type DbMaterialRow = {
  id: string;
  company_id: string;
  name: string;
  unit: string;
  active: boolean;
};

export type DbCompanySetupRow = {
  company_id: string;
  industry: string | null;
  planned_branch_count: number | null;
  use_regional_managers: boolean;
  use_branch_managers: boolean;
  other_capacity_label: string;
  updated_at?: string;
  branch_drafts: unknown;
  metric_config: unknown;
  current_step: number;
  setup_completed: boolean;
};

export function parseCapacityCounts(raw: unknown): Record<string, string> {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  const result: Record<string, string> = {};
  for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
    if (typeof value === "number" && Number.isFinite(value)) result[key] = branchNumberInput(value);
    else if (typeof value === "string" && value.trim() !== "") result[key] = value.trim();
  }
  return result;
}

export function serializeCapacityCounts(
  counts: Record<string, string>,
  industry: string,
): Record<string, number> {
  const result: Record<string, number> = {};
  for (const denom of denominatorsFor(industry)) {
    const raw = counts[denom.key] ?? "";
    if (raw.trim() === "") continue;
    const num = toNumber(raw);
    if (Number.isSafeInteger(num) && num >= denom.min) {
      result[denom.key] = num;
    }
  }
  return result;
}

function parseDraftBranches(raw: unknown): CompanySetupBranch[] {
  if (!Array.isArray(raw)) return [];
  const drafts: CompanySetupBranch[] = [];
  for (const entry of raw) {
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) continue;
    const rec = entry as Record<string, unknown>;
    const id = typeof rec["id"] === "string" && rec["id"].trim() ? rec["id"] : emptyBranch().id;
    drafts.push({
      id,
      persisted: false,
      name: typeof rec["name"] === "string" ? rec["name"] : "",
      postalCode: typeof rec["postalCode"] === "string" ? rec["postalCode"] : "",
      city: typeof rec["city"] === "string" ? rec["city"] : "",
      area: typeof rec["area"] === "string" ? rec["area"] : "",
      counts: parseCapacityCounts(rec["counts"]),
      ...(rec["cleaningSite"] != null && { cleaningSite: cleaningSite(rec["cleaningSite"]) }),
    });
  }
  return drafts;
}

export function canTrimBranch(branch: CompanySetupBranch): boolean {
  const values = [
    branch.name,
    branch.city,
    branch.postalCode ?? "",
    branch.area,
    ...Object.values(branch.counts),
  ];
  return (
    !branch.persisted &&
    branch.cleaningSite?.kind !== "warehouse" &&
    values.every((value) => !value.trim())
  );
}

// Only empty placeholders may be removed. Use the same rule for preview and persistence.
export function trimBranchPlan(branches: CompanySetupBranch[], count: number) {
  let excess = branches.length - count;
  if (excess <= 0) return branches;
  return [...branches]
    .reverse()
    .filter((branch) => {
      if (excess <= 0 || !canTrimBranch(branch)) return true;
      excess--;
      return false;
    })
    .reverse();
}

function persistedBranch(b: Omit<DbBranchRow, "company_id">): CompanySetupBranch {
  return {
    id: b.id,
    persisted: true,
    name: b.name,
    city: b.city ?? "",
    postalCode: resolvedPostalCode(b.city ?? "", b.postal_code),
    area: branchNumberInput(b.area_sqm),
    counts: parseCapacityCounts(b.capacity_counts),
    ...(storedCleaningSite(b.capacity_counts) && {
      cleaningSite: storedCleaningSite(b.capacity_counts),
    }),
    original: {
      city: b.city,
      postal_code: b.postal_code ?? null,
      area_sqm: b.area_sqm,
      capacity_counts: b.capacity_counts ?? {},
    },
  };
}

export function mergePersistedAndDraftBranches(
  dbBranches: DbBranchRow[],
  draftBranches: CompanySetupBranch[],
  plannedCount: number | null,
): CompanySetupBranch[] {
  return mergeDrafts(dbBranches.map(persistedBranch), draftBranches, plannedCount);
}

function mergeDrafts(
  persisted: CompanySetupBranch[],
  draftBranches: CompanySetupBranch[],
  plannedCount: number | null,
): CompanySetupBranch[] {
  const persistedIds = new Set(persisted.map((b) => b.id));
  let merged = [...persisted];

  for (const draft of draftBranches) {
    if (!persistedIds.has(draft.id)) {
      merged.push({ ...draft, persisted: false });
    }
  }

  if (plannedCount !== null && plannedCount >= 1) {
    merged = trimBranchPlan(merged, plannedCount);
    while (merged.length < plannedCount) {
      merged.push({ ...emptyBranch(), persisted: false });
    }
  }

  return merged;
}

function parseStoredMetricConfig(raw: unknown): CompanySetupMetricConfig | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const rec = raw as Record<string, unknown>;
  const industry = typeof rec["industry"] === "string" ? rec["industry"] : "";
  const groupsRaw = rec["groups"];
  const itemsRaw = rec["items"];
  if (
    !industries.includes(industry) ||
    !groupsRaw ||
    typeof groupsRaw !== "object" ||
    !Array.isArray(itemsRaw)
  ) {
    return null;
  }
  const g = groupsRaw as Record<string, unknown>;
  const groups: Record<MetricGroup, boolean> = {
    strom: Boolean(g["strom"]),
    wasser: Boolean(g["wasser"]),
    betriebsmittel: Boolean(g["betriebsmittel"]),
    zusatz: Boolean(g["zusatz"]),
  };
  const items: CompanySetupMetricItem[] = [];
  for (const entry of itemsRaw) {
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) continue;
    const itemRec = entry as Record<string, unknown>;
    const group = itemRec["group"] === "zusatz" ? "zusatz" : "betriebsmittel";
    const name = typeof itemRec["name"] === "string" ? itemRec["name"] : "";
    const unit = typeof itemRec["unit"] === "string" ? itemRec["unit"] : "";
    const id =
      typeof itemRec["id"] === "string" && itemRec["id"] ? itemRec["id"] : `${group}-${name}`;
    if (!name.trim()) continue;
    const next: CompanySetupMetricItem = {
      id,
      group,
      name,
      unit,
      active: Boolean(itemRec["active"]),
    };
    if (itemRec["pastPrices"] && typeof itemRec["pastPrices"] === "object") {
      const pastPrices = Object.entries(itemRec["pastPrices"]).flatMap(([unit, raw]) => {
        const price = tariffSchema.safeParse(raw);
        return price.success ? [[unit, price.data] as const] : [];
      });
      next.pastPrices = Object.fromEntries(pastPrices);
    }
    const tariff = tariffSchema.safeParse(itemRec["tariff"]);
    if (tariff.success) next.tariff = tariff.data;
    if (itemRec["custom"] === true) next.custom = true;
    if (typeof itemRec["materialId"] === "string" && itemRec["materialId"]) {
      next.materialId = itemRec["materialId"];
    }
    items.push(next);
  }
  const prices = utilityPricesSchema.safeParse(rec["prices"]);
  const weekday = rec["readingWeekday"];
  return {
    industry,
    groups,
    items,
    ...(prices.success && { prices: prices.data }),
    ...(rec["tariffDistricts"] !== undefined && { tariffDistricts: readDistricts(rec["tariffDistricts"]) }),
    ...(typeof weekday === "number" && Number.isInteger(weekday) && weekday >= 1 && weekday <= 7
      ? { readingWeekday: weekday }
      : {}),
  };
}

export function materialKey(item: { name: string; unit: string }) {
  return JSON.stringify([item.name.trim(), item.unit.trim()]).toLocaleLowerCase("de-DE");
}

function hasMaterialPrice({ tariff }: CompanySetupMetricItem) {
  return Boolean(tariff && (tariff.standard || Object.values(tariff.branches).some(Boolean)));
}

export function mergeMaterialsIntoMetrics(
  industry: string,
  storedConfig: CompanySetupMetricConfig | null,
  dbMaterials: DbMaterialRow[],
): CompanySetupMetricConfig {
  const base: CompanySetupMetricConfig = storedConfig
    ? {
        ...storedConfig,
        groups: { ...storedConfig.groups },
        items: storedConfig.items.map((item) => ({ ...item })),
      }
    : defaultMetrics(industry || industries[0]!);

  const byId = new Map(dbMaterials.map((m) => [m.id, m]));
  const byKey = new Map(dbMaterials.map((m) => [materialKey(m), m]));
  // An unbound suggestion may precede the actual saved article. Resolve identities
  // before applying database activity, so a suggestion cannot take over its price.
  const matched = new Map<string, CompanySetupMetricItem>();
  for (const item of base.items) {
    const key = materialKey(item);
    const match = byId.get(item.materialId ?? "") ?? byKey.get(key);
    const identity = match?.id ?? (item.materialId || key);
    const existing = matched.get(identity);
    // Older configurations can even contain the same ID twice. For equally
    // specific matches, prefer the row with the saved tariff.
    if (!existing) {
      matched.set(identity, item);
      continue;
    }
    const linked = item.materialId === identity;
    const previousLinked = existing.materialId === identity;
    const preferNew =
      linked !== previousLinked ? linked : hasMaterialPrice(item) && !hasMaterialPrice(existing);
    const keep = preferNew ? item : existing;
    const other = preferNew ? existing : item;
    if (other.pastPrices && linked && previousLinked)
      keep.pastPrices = { ...other.pastPrices, ...keep.pastPrices };
    matched.set(identity, keep);
  }
  base.items = [...matched].map(([id, item]) => {
    const match = byId.get(id);
    if (!match) return item;
    // An older configuration or overlapping reads can still have another unit.
    // Keep its price attached to that unit, just as in an explicit unit change.
    return {
      ...changeMaterialUnit(item, match.unit),
      materialId: id,
      name: match.name,
      active: match.active,
    };
  });

  for (const material of dbMaterials) {
    if (matched.has(material.id)) continue;
    base.items.push({
      id: `mat-${material.id}`,
      group: "betriebsmittel",
      name: material.name,
      unit: material.unit,
      active: material.active,
      custom: true,
      materialId: material.id,
    });
  }

  base.items = uniqueMetricIds(base.items);
  return base;
}

// Old configurations can contain the same suggestion ID for two units.
// Keep the original material references and only disambiguate form keys.
export function uniqueMetricIds(items: CompanySetupMetricItem[]) {
  const keys = new Set<string>();
  return items.map((item) => {
    let id = item.id;
    if (keys.has(id)) {
      const base = item.materialId ? "mat-" + item.materialId : id + "-" + item.unit;
      id = base;
      let index = 2;
      while (keys.has(id)) id = base + "-" + index++;
    }
    keys.add(id);
    return id === item.id ? item : { ...item, id };
  });
}

export function resolveInitialCompanySetup(
  company: DbCompanyRow,
  setupRow: DbCompanySetupRow | null,
  dbBranches: DbBranchRow[],
  dbMaterials: DbMaterialRow[],
): CompanySetupState {
  if (!setupRow) {
    const hasExistingBranches = dbBranches.length > 0;
    const branches = mergePersistedAndDraftBranches(
      dbBranches,
      [],
      hasExistingBranches ? dbBranches.length : null,
    );
    return {
      companyId: company.id,
      companyName: company.name,
      industry: "",
      plannedBranchCount: hasExistingBranches ? dbBranches.length : null,
      useRegionalManagers: false,
      useBranchManagers: false,
      otherCapacityLabel: "",
      branches,
      metrics:
        dbMaterials.length > 0
          ? mergeMaterialsIntoMetrics(industries[0]!, null, dbMaterials)
          : null,
      currentStep: hasExistingBranches ? 3 : 1,
      setupCompleted: hasExistingBranches,
      hasSavedSetupRow: false,
    };
  }

  const industry =
    setupRow.industry && industries.includes(setupRow.industry) ? setupRow.industry : "";
  const plannedBranchCount =
    typeof setupRow.planned_branch_count === "number" && setupRow.planned_branch_count >= 1
      ? setupRow.planned_branch_count
      : dbBranches.length > 0
        ? dbBranches.length
        : null;
  // Before regional assignments, branch_drafts was just the array of unfinished sites.
  const stored = setupRow.branch_drafts;
  const plan =
    stored && typeof stored === "object" && !Array.isArray(stored)
      ? (stored as Record<string, unknown>)
      : null;
  const draftBranches = parseDraftBranches(plan ? plan["drafts"] : stored);
  const branches = mergePersistedAndDraftBranches(dbBranches, draftBranches, plannedBranchCount);
  const regions = setupRow.use_regional_managers
    ? normalizeRegions(plan?.["regions"], branches)
    : [];
  // The old two-flag setup could show one region and "Ja" without a saved plan.
  // A standalone "Ja" with zero regions is an independent choice and must survive.
  const legacyPreset = setupRow.setup_completed && !plan && setupRow.use_regional_managers;
  const storedMetrics = parseStoredMetricConfig(setupRow.metric_config);
  const metrics =
    industry || storedMetrics || dbMaterials.length > 0
      ? mergeMaterialsIntoMetrics(
          industry || storedMetrics?.industry || industries[0]!,
          storedMetrics,
          dbMaterials,
        )
      : null;
  const stepRaw = setupRow.current_step;
  const currentStep: 1 | 2 | 3 = stepRaw === 3 ? 3 : stepRaw === 2 ? 2 : 1;

  return {
    companyId: company.id,
    companyName: company.name,
    industry,
    plannedBranchCount,
    useRegionalManagers: !legacyPreset && Boolean(setupRow.use_regional_managers),
    regions,
    setupRevision: setupRow.updated_at,
    useBranchManagers: !legacyPreset && Boolean(setupRow.use_branch_managers),
    otherCapacityLabel:
      typeof setupRow.other_capacity_label === "string" ? setupRow.other_capacity_label : "",
    branches,
    metrics,
    currentStep,
    setupCompleted: Boolean(setupRow.setup_completed),
    hasSavedSetupRow: true,
  };
}

export function validateCompanyStep1(form: {
  name: string;
  industry: string;
  branches: string;
}): Partial<Record<"name" | "industry" | "branches", string>> {
  const errors: Partial<Record<"name" | "industry" | "branches", string>> = {};
  const trimmedName = form.name.trim();
  if (trimmedName.length < 2) errors.name = "Bitte geben Sie einen Unternehmensnamen ein.";
  else if (trimmedName.length > 120) errors.name = "Bitte verwenden Sie höchstens 120 Zeichen.";

  if (!industries.includes(form.industry)) {
    errors.industry = "Bitte wählen Sie eine Branche aus.";
  }

  const parsedBranches = Number(form.branches.trim());
  if (parsedBranches > 10_000) {
    errors.branches = "Bitte geben Sie höchstens 10.000 Standorte ein.";
  } else if (!form.branches.trim() || !Number.isInteger(parsedBranches) || parsedBranches < 1) {
    errors.branches = "Bitte geben Sie mindestens 1 Standort als ganze Zahl an.";
  }

  return errors;
}

export async function loadCompanySetup(
  companyId: string,
  fallbackName: string,
): Promise<CompanySetupState> {
  const [companyRes, setupRes, branches, materials] = await Promise.all([
    supabase.from("companies").select("id, name").eq("id", companyId).single(),
    supabase.from("company_setup").select("*").eq("company_id", companyId).maybeSingle(),
    setupRows<DbBranchRow>(
      (start, end) =>
        supabase
          .from("branches")
          .select("id, company_id, name, city, postal_code, area_sqm, capacity_counts, created_at")
          .eq("company_id", companyId)
          .order("created_at", { ascending: true })
          .order("name", { ascending: true })
          .order("id")
          .range(start, end),
      "Standorte konnten nicht geladen werden.",
    ),
    setupRows<DbMaterialRow>(
      (start, end) =>
        supabase
          .from("materials")
          .select("id, company_id, name, unit, active")
          .eq("company_id", companyId)
          .order("created_at", { ascending: true })
          .order("name", { ascending: true })
          .order("id")
          .range(start, end),
      "Kennzahlen konnten nicht geladen werden.",
    ),
  ]);

  if (companyRes.error && !fallbackName) {
    throw new Error("Unternehmensdaten konnten nicht geladen werden.");
  }
  if (setupRes.error) {
    throw new Error("Einrichtungsstand konnte nicht geladen werden.");
  }

  const company: DbCompanyRow = companyRes.data
    ? { id: companyRes.data.id, name: companyRes.data.name }
    : { id: companyId, name: fallbackName };

  return resolveInitialCompanySetup(
    company,
    (setupRes.data as DbCompanySetupRow | null) ?? null,
    branches,
    materials,
  );
}

function serializeBranchPlan(
  branches: CompanySetupBranch[],
  regions?: CompanyRegion[],
): NonNullable<Json> {
  const drafts = branches
    .filter((b) => !b.persisted)
    .map((b) => ({
      id: b.id,
      name: b.name,
      city: b.city,
      postalCode: b.postalCode ?? "",
      area: b.area,
      counts: b.counts,
      ...(b.cleaningSite && { cleaningSite: b.cleaningSite }),
    }));
  // An explicit empty plan distinguishes a saved zero from the old array-only format.
  return regions ? { drafts, regions: normalizeRegions(regions, branches) } : drafts;
}

// Check the revision loaded by this tab before touching other tables. Never
// adopt another tab's newer revision without also loading its form values.
async function checkSetupRevision(state: CompanySetupState) {
  const { data, error } = await supabase
    .from("company_setup")
    .select("updated_at")
    .eq("company_id", state.companyId)
    .maybeSingle();
  if (error) throw new Error("Die gespeicherten Einstellungen konnten nicht geprüft werden.");
  if (state.hasSavedSetupRow !== Boolean(data) || data?.updated_at !== state.setupRevision) {
    throw new Error(setupConflict);
  }
}

const incompleteSetup =
  "Einrichtung nicht abgeschlossen. Bitte laden Sie die Seite neu und prüfen Sie Standorte und Kennzahlen.";

// Compare again in the write itself. A concurrent first setup must never be
// overwritten by an upsert. Keep the revision returned by the database trigger.
async function writeSetup(
  state: CompanySetupState,
  changes: TablesUpdate<"company_setup">,
  failure: string,
) {
  if (state.hasSavedSetupRow && !state.setupRevision) throw new Error(setupConflict);
  const setup = supabase.from("company_setup");
  const write = state.setupRevision
    ? setup.update(changes).eq("company_id", state.companyId).eq("updated_at", state.setupRevision)
    : setup.insert({
        company_id: state.companyId,
        industry: state.industry || null,
        planned_branch_count: state.plannedBranchCount,
        current_step: state.currentStep,
        setup_completed: state.setupCompleted,
        ...changes,
      });
  const { data, error } = await write.select("updated_at").maybeSingle();
  if (error?.code === "23505" || error?.code === "40001" || (!error && !data)) {
    throw new Error(setupConflict);
  }
  if (changes.setup_completed && !state.setupCompleted && error?.code === "23514")
    throw new Error(incompleteSetup);
  if (error || !data?.updated_at) throw new Error(failure);
  return data.updated_at;
}

// A rename and the organization edit must commit together, even across tabs.
async function writeCompanySettings(
  state: CompanySetupState,
  name: string,
  setup: TablesUpdate<"company_setup">,
) {
  const failure = "Die Unternehmensdaten konnten nicht gespeichert werden.";
  if (state.hasSavedSetupRow && !state.setupRevision) throw new Error(setupConflict);
  const args = {
    p_company_id: state.companyId,
    p_expected_updated_at: state.setupRevision ?? null,
    p_expected_name: state.companyName,
    p_name: name,
    p_setup: setup,
  };
  // Temporary local RPC type until the generated database types include this migration.
  const client = supabase as unknown as {
    rpc(
      fn: "tnc_save_company_settings",
      body: typeof args,
    ): PromiseLike<{
      data: string | null;
      error: { code?: string } | null;
    }>;
  };
  const { data, error } = await client.rpc("tnc_save_company_settings", args);
  if (error?.code === "40001" || error?.code === "23505") throw new Error(setupConflict);
  if (error || typeof data !== "string" || !data) throw new Error(failure);
  return data;
}

// A single saved location may leave company_setup.updated_at unchanged.
// Before trimming a plan, check that it still contains every registered location.
async function checkRemainingBranches(state: CompanySetupState, branches: CompanySetupBranch[]) {
  const remaining = new Set(branches.map(({ id }) => id));
  if (state.branches.every(({ id }) => remaining.has(id))) return;
  await checkRegisteredIds(state, (id) => !remaining.has(id));
}

async function checkRegisteredIds(state: CompanySetupState, conflicts: (id: string) => boolean) {
  const pageSize = 500;
  for (let offset = 0; ; offset += pageSize) {
    const { data, error } = await supabase
      .from("branches")
      .select("id")
      .eq("company_id", state.companyId)
      .order("id")
      .range(offset, offset + pageSize - 1);
    if (error || !data)
      throw new Error("Die gespeicherten Standorte konnten nicht geprüft werden.");
    if (data.some(({ id }) => conflicts(id))) throw new Error(setupConflict);
    if (data.length < pageSize) return;
  }
}

export async function saveCompanyStep1(
  state: CompanySetupState,
  input: {
    name: string;
    industry: string;
    plannedBranchCount: number;
    useRegionalManagers: boolean;
    useBranchManagers: boolean;
    organization?: { branches: CompanySetupBranch[]; regions: CompanyRegion[] };
  },
): Promise<CompanySetupState> {
  const trimmedName = input.name.trim();
  const persisted = state.branches.filter((b) => b.persisted);
  const unsavedDrafts = (input.organization?.branches ?? state.branches).filter(
    (b) => !b.persisted,
  );
  const nextBranches = mergeDrafts(persisted, unsavedDrafts, input.plannedBranchCount);
  if (nextBranches.length !== input.plannedBranchCount) {
    throw new Error(
      "Die Anzahl darf nicht kleiner als die Zahl der bereits erfassten Standorte sein.",
    );
  }
  await checkRemainingBranches(state, nextBranches);
  const nextStep: 1 | 2 | 3 = state.setupCompleted ? state.currentStep : 2;

  const regions = input.useRegionalManagers
    ? normalizeRegions(input.organization?.regions ?? state.regions, nextBranches).map(
        (region) => ({ ...region, name: region.name.trim() }),
      )
    : [];
  const values = {
    industry: input.industry,
    planned_branch_count: input.plannedBranchCount,
    use_regional_managers: input.useRegionalManagers,
    use_branch_managers: input.useBranchManagers,
    branch_drafts: serializeBranchPlan(nextBranches, regions),
    ...(!state.setupCompleted && { current_step: nextStep }),
  };

  const setupRevision = await writeCompanySettings(state, trimmedName, values);

  return {
    ...state,
    companyName: trimmedName,
    industry: input.industry,
    plannedBranchCount: input.plannedBranchCount,
    useRegionalManagers: input.useRegionalManagers,
    useBranchManagers: input.useBranchManagers,
    branches: nextBranches,
    regions,
    setupRevision,
    currentStep: nextStep,
    hasSavedSetupRow: true,
  };
}

function postalIssue(branch: CompanySetupBranch) {
  if (
    !resolvedPostalCode(branch.city, branch.postalCode) &&
    (postalOptions(branch.city).length > 1 || branch.postalCode)
  ) {
    return `Bitte die PLZ für „${branch.name}“ auswählen oder prüfen.`;
  }
  return null;
}

export function validateCompanyBranches(
  branches: CompanySetupBranch[],
  industry: string,
  otherLabel: string,
) {
  const issues = validateBranches({ branches, otherLabel }, industry);
  for (const branch of branches) {
    const postal = postalIssue(branch);
    if (postal) issues[branch.id] = { ...issues[branch.id], postal };
  }
  return issues;
}

// A saved progress indicator or a direct URL is not proof of completed setup.
// Existing customers can continue to edit prices while planning further branches.
export function setupStepFor(state: CompanySetupState, requested: 1 | 2 | 3) {
  if (state.setupCompleted || requested === 1) return requested;
  const { industry, branches, plannedBranchCount, otherCapacityLabel } = state;
  if (!state.hasSavedSetupRow || !industries.includes(industry) || !plannedBranchCount) return 1;
  if (
    requested === 2 ||
    branches.length !== plannedBranchCount ||
    branches.some((branch) => !branch.persisted) ||
    Object.keys(validateCompanyBranches(branches, industry, otherCapacityLabel)).length
  )
    return 2;
  return 3;
}

function partialSaveError(saved: number, error: unknown) {
  const message = error instanceof Error ? error.message : "Speichern fehlgeschlagen.";
  const count = saved === 1 ? "Ein Standort wurde" : `${saved} Standorte wurden`;
  return new Error(`${count} bereits gespeichert. ${message}`, { cause: error });
}

export async function saveCompanyStep2Draft(
  state: CompanySetupState,
  branches: CompanySetupBranch[],
  otherCapacityLabel: string,
  plannedBranchCount: number,
  onPartialSave?: (branches: CompanySetupBranch[]) => void,
): Promise<CompanySetupState> {
  // Draft JSON only includes new cards. Save edits to already registered sites
  // with the same optimistic checks as an individual card save.
  const saved = [...branches];
  const pending = branches.flatMap((b, index) => {
    if (!b.persisted) return [];
    if (!b.original) throw new Error(setupConflict);
    const before = persistedBranch({ ...b.original, id: b.id, name: b.name });
    const changed =
      (state.industry === cleaningIndustry &&
        JSON.stringify(cleaningSite(b.cleaningSite)) !==
          JSON.stringify(cleaningSite(before.cleaningSite))) ||
      b.city !== before.city ||
      b.area !== before.area ||
      b.postalCode !== before.postalCode ||
      denominatorsFor(state.industry).some(
        ({ key }) => (b.counts[key] ?? "") !== (before.counts[key] ?? ""),
      );
    if (!changed) return [];
    if (Object.keys(validateBranch(b, state.industry)).length) {
      throw new Error(`Bitte prüfen Sie die Angaben für „${b.name}“.`);
    }
    const postal = postalIssue(b);
    if (postal) throw new Error(postal);
    return [{ branch: b, index }];
  });
  // Registering a planned ID in another tab may not advance the setup revision.
  // A registered site supersedes draft JSON on reload, so never report a stale
  // draft as saved when its persisted counterpart is already visible.
  const drafts = new Set(branches.filter((b) => !b.persisted).map((b) => b.id));
  if (state.branches.some((b) => drafts.has(b.id))) {
    await checkRegisteredIds(state, (id) => drafts.has(id));
  }
  if (pending.length) await checkSetupRevision(state);
  let setupRevision: string;
  try {
    for (const { branch, index } of pending) saved[index] = await persistBranch(state, branch);
    setupRevision = await writeSetup(
      state,
      {
        planned_branch_count: plannedBranchCount,
        other_capacity_label: otherCapacityLabel.trim(),
        branch_drafts: serializeBranchPlan(saved, state.regions),
        ...(!state.setupCompleted && { current_step: 2 }),
      },
      "Der Standortentwurf konnte nicht gespeichert werden.",
    );
  } catch (error) {
    const written = saved.filter((branch, index) => branch !== branches[index]).length;
    if (written) {
      onPartialSave?.(saved);
      throw partialSaveError(written, error);
    }
    throw error;
  }

  return {
    ...state,
    setupRevision,
    plannedBranchCount,
    otherCapacityLabel: otherCapacityLabel.trim(),
    branches: saved,
    currentStep: state.setupCompleted ? state.currentStep : 2,
    hasSavedSetupRow: true,
  };
}

export function previewBranchRemoval(state: CompanySetupState, id: string) {
  const branches = state.branches.filter((item) => item.id !== id);
  return { branches, ...fitRegionPlan(state.regions, branches, id) };
}

// A confirmed removal only changes the saved plan. Unsaved fields on other
// cards stay in the form and existing locations cannot be removed here.
export async function removePlannedBranch(state: CompanySetupState, id: string) {
  const removed = state.branches.find((item) => item.id === id);
  if (!removed || removed.persisted || state.branches.length <= 1) throw new Error(setupConflict);
  const { branches, regions } = previewBranchRemoval(state, id);
  await checkRemainingBranches(state, branches);
  const setupRevision = await writeSetup(
    state,
    {
      planned_branch_count: branches.length,
      branch_drafts: serializeBranchPlan(branches, regions),
    },
    "Der Standort konnte nicht aus der Planung entfernt werden.",
  );
  return {
    ...state,
    setupRevision,
    branches,
    regions,
    plannedBranchCount: branches.length,
    hasSavedSetupRow: true,
  };
}

export async function saveCompanyBranch(
  state: CompanySetupState,
  branch: CompanySetupBranch,
): Promise<CompanySetupBranch> {
  await checkSetupRevision(state);
  return persistBranch(state, branch);
}

async function persistBranch(
  state: CompanySetupState,
  branch: CompanySetupBranch,
): Promise<CompanySetupBranch> {
  if (Object.keys(validateBranch(branch, state.industry)).length > 0) {
    throw new Error("Bitte prüfen Sie die Standortangaben.");
  }
  const postal = postalIssue(branch);
  if (postal) throw new Error(postal);
  const postalCode = resolvedPostalCode(branch.city, branch.postalCode);
  // An industry change hides the previous capacity fields. Preserve them in
  // storage but still allow a user to clear an optional field of this industry.
  const original = branch.original?.capacity_counts;
  const capacities: Record<string, Json> =
    original && typeof original === "object" && !Array.isArray(original)
      ? { ...(original as Record<string, Json>) }
      : {};
  // An existing draft can already have values from a previous industry
  // before its first insert. Carry forward only known, valid capacity fields.
  if (!branch.persisted) {
    for (const industry of industries) {
      Object.assign(capacities, serializeCapacityCounts(branch.counts, industry));
    }
  }
  for (const { key } of denominatorsFor(state.industry)) delete capacities[key];
  if (state.industry === cleaningIndustry)
    capacities["cleaningSite"] = cleaningSite(branch.cleaningSite);
  const values = {
    postal_code: postalCode || null,
    city: branch.city.trim(),
    area_sqm: branch.area.trim() ? toNumber(branch.area) : null,
    capacity_counts: { ...capacities, ...serializeCapacityCounts(branch.counts, state.industry) },
  };
  if (!branch.persisted) {
    // Registration and plan edits take the same lock on the server. An earlier
    // read in checkSetupRevision cannot protect a draft removed in between.
    if (state.hasSavedSetupRow && !state.setupRevision) throw new Error(setupConflict);
    const args = {
      p_company_id: state.companyId,
      p_expected_updated_at: state.setupRevision ?? null,
      p_branch: {
        ...values,
        company_id: state.companyId,
        name: branch.name.trim(),
        ...(/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(branch.id) && { id: branch.id }),
      },
    };
    const client = supabase as unknown as {
      rpc(
        fn: "tnc_register_branch",
        body: typeof args,
      ): PromiseLike<{
        data: Omit<DbBranchRow, "company_id"> | null;
        error: { code?: string } | null;
      }>;
    };
    const { data, error } = await client.rpc("tnc_register_branch", args);
    if (error?.code === "40001") throw new Error(setupConflict);
    if (error || !data?.id || !data.name) {
      throw new Error(`Standort „${branch.name}“ konnte nicht gespeichert werden.`);
    }
    return persistedBranch(data);
  }

  const table = supabase.from("branches");
  const columns = "id,name,city,postal_code,area_sqm,capacity_counts";
  const write = () => {
    // A branch save does not necessarily change company_setup.updated_at. Check
    // all stored fields in the UPDATE itself, including nulls and the full JSONB.
    const before = branch.original;
    if (!before) throw new Error(setupConflict);
    const update = table
      .update(values)
      .eq("id", branch.id)
      .eq("company_id", state.companyId)
      .eq("name", branch.name)
      .eq("capacity_counts", JSON.stringify(before.capacity_counts));
    for (const column of ["city", "postal_code", "area_sqm"] as const) {
      const expected = before[column];
      if (expected == null) update.is(column, null);
      else update.eq(column, expected);
    }
    return update;
  };
  const { data, error } = await write().select(columns).maybeSingle();
  if (!error && !data) {
    throw new Error(
      `Standort „${branch.name}“ wurde zwischenzeitlich geändert. Bitte laden Sie die Seite neu.`,
    );
  }
  if (error || !data) throw new Error(`Standort „${branch.name}“ konnte nicht gespeichert werden.`);
  return persistedBranch(data);
}

// The settings page saves one card at a time. Leave all other card drafts untouched.
export async function saveBranchSettings(state: CompanySetupState, count: number, label: string) {
  const changes = {
    ...(count !== state.plannedBranchCount && { planned_branch_count: count }),
    ...(state.industry === "Sonstige Branche" &&
      label.trim() !== state.otherCapacityLabel && { other_capacity_label: label.trim() }),
  };
  if (!Object.keys(changes).length) return state.setupRevision;
  try {
    return await writeSetup(
      state,
      changes,
      "Bitte erneut speichern, um die Unternehmensangaben zu aktualisieren.",
    );
  } catch (error) {
    throw partialSaveError(1, error);
  }
}

export async function saveCompanyStep2Complete(
  state: CompanySetupState,
  branches: CompanySetupBranch[],
  otherCapacityLabel: string,
  onPartialSave?: (branches: CompanySetupBranch[]) => void,
): Promise<CompanySetupState> {
  const validation = validateCompanyBranches(branches, state.industry, otherCapacityLabel);
  if (!branches.length || Object.keys(validation).length > 0) {
    const postal = Object.values(validation).find((issue) => issue["postal"])?.["postal"];
    throw new Error(postal ?? "Bitte prüfen Sie die markierten Standortangaben.");
  }
  if (branches.some((branch) => branch.persisted && !branch.original)) {
    throw new Error(setupConflict);
  }

  const persistedBranches: CompanySetupBranch[] = [];
  const nextStep: 1 | 2 | 3 = 3;
  let setupRevision: string;
  await checkSetupRevision(state);
  try {
    for (const branch of branches) {
      persistedBranches.push(await persistBranch(state, branch));
    }
    setupRevision = await writeSetup(
      state,
      {
        planned_branch_count: persistedBranches.length,
        other_capacity_label: otherCapacityLabel.trim(),
        branch_drafts: serializeBranchPlan(persistedBranches, state.regions),
        current_step: nextStep,
      },
      "Der Einrichtungsstand konnte nicht gespeichert werden.",
    );
  } catch (error) {
    // Keep acknowledged IDs and snapshots on retry, plus all still-unsaved edits.
    if (persistedBranches.length > 0) {
      onPartialSave?.([...persistedBranches, ...branches.slice(persistedBranches.length)]);
      throw partialSaveError(persistedBranches.length, error);
    }
    throw error;
  }

  return {
    ...state,
    setupRevision,
    plannedBranchCount: persistedBranches.length,
    otherCapacityLabel: otherCapacityLabel.trim(),
    branches: persistedBranches,
    currentStep: nextStep,
    hasSavedSetupRow: true,
  };
}

export type MetricSection = MetricGroup | "readingWeekday";

// Copy exactly one section, both for the database write and for refreshing its editor.
export function withMetricSection(
  base: CompanySetupMetricConfig,
  source: CompanySetupMetricConfig,
  section: MetricSection,
): CompanySetupMetricConfig {
  if (section === "readingWeekday") {
    return { ...base, readingWeekday: source.readingWeekday ?? 1 };
  }
  const groups = { ...base.groups, [section]: source.groups[section] };
  if (section === "strom" || section === "wasser") {
    return { ...base, groups, prices: { ...base.prices, [section]: source.prices?.[section] } };
  }
  const items = [
    ...base.items.filter((item) => item.group !== section),
    ...source.items.filter((item) => item.group === section),
  ];
  // The industry-specific suggestions belong to the Zusatzartikel section.
  return {
    ...base,
    groups,
    items,
    industry: section === "zusatz" ? source.industry : base.industry,
  };
}

type MaterialChange = {
  id: string;
  name: string;
  unit: string;
  active: boolean;
  isNew: boolean;
};

async function writeMetrics(
  state: CompanySetupState,
  metricConfig: Json,
  changes: MaterialChange[],
): Promise<string> {
  const failed = "Die Kennzahlen konnten nicht gespeichert werden.";
  if (!changes.length) {
    // Unit changes already run in the same transaction via sync_counting_units.
    return writeSetup(
      state,
      {
        metric_config: metricConfig,
        ...(!state.setupCompleted && {
          current_step: 3,
          setup_completed: true,
          completed_at: new Date().toISOString(),
        }),
      },
      failed,
    );
  }
  if (state.hasSavedSetupRow && !state.setupRevision) throw new Error(setupConflict);
  // One transaction locks this company's revision before touching any articles.
  // Never retry with individual table writes if the server rejects the transaction.
  const args = {
    p_company_id: state.companyId,
    p_expected_updated_at: state.setupRevision ?? null,
    p_config: metricConfig,
    p_materials: changes,
    p_complete: !state.setupCompleted,
  };
  // PostgreSQL accepts a null revision for first setup. The generated RPC type omits null.
  const { data, error } = await supabase.rpc(
    "tnc_save_metrics",
    args as Database["public"]["Functions"]["tnc_save_metrics"]["Args"],
  );
  if (!state.setupCompleted && error?.code === "23514") throw new Error(incompleteSetup);
  if (error?.code === "40001") throw new Error(setupConflict);
  if (error?.code === "23505") {
    throw new Error("Ein Artikel existiert bereits. Bitte die Liste neu laden und prüfen.");
  }
  if (error || typeof data !== "string" || !data) throw new Error(failed);
  return data;
}

export async function saveCompanyStep3Complete(
  state: CompanySetupState,
  config: CompanySetupMetricConfig,
  section?: MetricSection,
): Promise<CompanySetupState> {
  if (setupStepFor(state, 3) !== 3) {
    throw new Error(
      "Bitte zuerst alle geplanten Standorte und Vergleichsgrößen vollständig speichern.",
    );
  }
  const selected = section
    ? withMetricSection(
        { industry: config.industry, groups: config.groups, items: [] },
        config,
        section,
      )
    : config;
  const metricError = validateMetrics(selected);
  if (metricError) throw new Error(metricError);

  if (section) {
    const saved = state.metrics ?? defaultMetrics(state.industry || industries[0]!);
    config = withMetricSection(saved, selected, section);
  }

  const savedItems = new Map(state.metrics?.items.map((item) => [item.materialId, item]));
  const changes: MaterialChange[] = [];
  const updatedItems = config.items.map((item): CompanySetupMetricItem => {
    if (section && item.group !== section) return item;
    const active = Boolean(config.groups[item.group] && item.active);
    const isNew = !item.materialId;
    if (isNew && !active) return item;
    const id = item.materialId || crypto.randomUUID();
    const name = isNew ? item.name.trim() : item.name;
    const unit = item.unit.trim();
    const groupChanged = state.metrics?.groups[item.group] !== config.groups[item.group];
    if (isNew || groupChanged || savedItems.get(id)?.active !== active) {
      changes.push({ id, name, unit, active, isNew });
    }
    const previous = savedItems.get(id)?.unit;
    const updated = { ...item, name, unit, materialId: id };
    const oldUnit = previous && materialPriceUnit(updated, previous);
    if (previous && oldUnit && oldUnit !== unit && !Object.hasOwn(item.pastPrices ?? {}, oldUnit)) {
      updated.pastPrices = { ...item.pastPrices, [previous]: { standard: "", branches: {} } };
    }
    return updated;
  });

  // Reject duplicate drafts even before sending. The server verifies again under lock.
  const seen = new Set<string>();
  const ids = new Set<string>();
  for (const item of updatedItems) {
    // Inactive drafts can otherwise bind to an existing material on reload.
    const key = materialKey(item);
    if (seen.has(key) || (item.materialId && ids.has(item.materialId))) {
      throw new Error(`„${item.name}“ ist mit dieser Einheit bereits vorhanden.`);
    }
    seen.add(key);
    if (item.materialId) ids.add(item.materialId);
  }

  const nextConfig = { ...config, groups: { ...config.groups }, items: updatedItems };
  const storedItems = updatedItems.map((item) => {
    const expectedUnit = item.materialId && savedItems.get(item.materialId)?.unit;
    return expectedUnit ? { ...item, expectedUnit } : item;
  });
  const metricConfig = { ...nextConfig, items: storedItems } as unknown as Json;
  const setupRevision = await writeMetrics(state, metricConfig, changes);

  return {
    ...state,
    setupRevision,
    metrics: nextConfig,
    currentStep: 3,
    setupCompleted: true,
    hasSavedSetupRow: true,
  };
}
