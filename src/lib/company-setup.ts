import { tariffSchema, utilityPricesSchema, type UtilityPrices } from "./utility-prices";
import { postalOptions, resolvedPostalCode } from "./postal-codes";
import { supabase } from "@/integrations/supabase/client";
import type { Json } from "@/integrations/supabase/types";
import { industries } from "./demo";
import { normalizeRegions, type CompanyRegion } from "./company-regions";
import {
  defaultMetrics,
  denominatorsFor,
  emptyBranch,
  toNumber,
  validateBranches,
  validateMetrics,
  type BranchDraft,
  type MetricGroup,
  type MetricItem,
} from "./setup";

export type CompanySetupBranch = BranchDraft & {
  persisted: boolean;
  postalCode?: string;
};

export type CompanySetupMetricItem = MetricItem & {
  materialId?: string;
};

export type CompanySetupMetricConfig = {
  /** ISO weekday, Monday = 1. Older company configurations default to Monday. */
  readingWeekday?: number;
  prices?: UtilityPrices;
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
    if (typeof value === "number" && Number.isFinite(value)) result[key] = String(value);
    else if (typeof value === "string" && value.trim() !== "") result[key] = value.trim();
  }
  return result;
}

export function serializeCapacityCounts(counts: Record<string, string>, industry: string): Record<string, number> {
  const result: Record<string, number> = {};
  for (const denom of denominatorsFor(industry)) {
    const raw = counts[denom.key] ?? "";
    if (raw.trim() === "") continue;
    const num = toNumber(raw);
    if (Number.isFinite(num) && Number.isInteger(num) && num >= denom.min) {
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
    });
  }
  return drafts;
}

export function canTrimBranch(branch: CompanySetupBranch): boolean {
  const values = [branch.name, branch.city, branch.postalCode ?? "", branch.area, ...Object.values(branch.counts)];
  return !branch.persisted && values.every(value => !value.trim());
}

// Only empty placeholders may be removed. Use the same rule for preview and persistence.
export function trimBranchPlan(branches: CompanySetupBranch[], count: number) {
  let excess = branches.length - count;
  if (excess <= 0) return branches;
  return [...branches].reverse().filter(branch => {
    if (excess <= 0 || !canTrimBranch(branch)) return true;
    excess--;
    return false;
  }).reverse();
}

export function mergePersistedAndDraftBranches(
  dbBranches: DbBranchRow[],
  draftBranches: CompanySetupBranch[],
  plannedCount: number | null,
): CompanySetupBranch[] {
  const persistedIds = new Set(dbBranches.map((b) => b.id));
  let merged: CompanySetupBranch[] = dbBranches.map((b) => ({
    id: b.id,
    persisted: true,
    name: b.name,
    city: b.city ?? "",
    postalCode: resolvedPostalCode(b.city ?? "", b.postal_code),
    area: b.area_sqm != null ? String(b.area_sqm) : "",
    counts: parseCapacityCounts(b.capacity_counts),
  }));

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
  if (!industries.includes(industry) || !groupsRaw || typeof groupsRaw !== "object" || !Array.isArray(itemsRaw)) {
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
    const id = typeof itemRec["id"] === "string" && itemRec["id"] ? itemRec["id"] : `${group}-${name}`;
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
    industry, groups, items,
    ...(prices.success && { prices: prices.data }),
    ...(typeof weekday === "number" && Number.isInteger(weekday) && weekday >= 1 && weekday <= 7
      ? { readingWeekday: weekday }
      : {}),
  };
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

  const matchedMaterialIds = new Set<string>();

  for (const item of base.items) {
    const match =
      (item.materialId ? dbMaterials.find((m) => m.id === item.materialId) : undefined) ??
      dbMaterials.find(
        (m) =>
          !matchedMaterialIds.has(m.id) &&
          m.name.trim().toLowerCase() === item.name.trim().toLowerCase() &&
          m.unit.trim().toLowerCase() === item.unit.trim().toLowerCase(),
      );
    if (match) {
      matchedMaterialIds.add(match.id);
      item.materialId = match.id;
      item.name = match.name;
      item.unit = match.unit;
      item.active = match.active;
    }
  }

  for (const material of dbMaterials) {
    if (matchedMaterialIds.has(material.id)) continue;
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

  return base;
}

export function resolveInitialCompanySetup(
  company: DbCompanyRow,
  setupRow: DbCompanySetupRow | null,
  dbBranches: DbBranchRow[],
  dbMaterials: DbMaterialRow[],
): CompanySetupState {
  if (!setupRow) {
    const hasExistingBranches = dbBranches.length > 0;
    const branches = mergePersistedAndDraftBranches(dbBranches, [], hasExistingBranches ? dbBranches.length : null);
    return {
      companyId: company.id,
      companyName: company.name,
      industry: "",
      plannedBranchCount: hasExistingBranches ? dbBranches.length : null,
      useRegionalManagers: false,
      useBranchManagers: false,
      otherCapacityLabel: "",
      branches,
      metrics: dbMaterials.length > 0 ? mergeMaterialsIntoMetrics(industries[0]!, null, dbMaterials) : null,
      currentStep: hasExistingBranches ? 3 : 1,
      setupCompleted: hasExistingBranches,
      hasSavedSetupRow: false,
    };
  }

  const industry = setupRow.industry && industries.includes(setupRow.industry) ? setupRow.industry : "";
  const plannedBranchCount =
    typeof setupRow.planned_branch_count === "number" && setupRow.planned_branch_count >= 1
      ? setupRow.planned_branch_count
      : dbBranches.length > 0
        ? dbBranches.length
        : null;
  // Before regional assignments, branch_drafts was just the array of unfinished sites.
  const stored = setupRow.branch_drafts;
  const plan = stored && typeof stored === "object" && !Array.isArray(stored)
    ? stored as Record<string, unknown> : null;
  const draftBranches = parseDraftBranches(plan ? plan["drafts"] : stored);
  const branches = mergePersistedAndDraftBranches(dbBranches, draftBranches, plannedBranchCount);
  const regions = setupRow.use_regional_managers ? normalizeRegions(plan?.["regions"], branches) : [];
  // The old two-flag setup could show one region and "Ja" without a saved plan.
  // A standalone "Ja" with zero regions is an independent choice and must survive.
  const legacyPreset = setupRow.setup_completed && !plan && setupRow.use_regional_managers;
  const storedMetrics = parseStoredMetricConfig(setupRow.metric_config);
  const metrics =
    industry || storedMetrics || dbMaterials.length > 0
      ? mergeMaterialsIntoMetrics(industry || storedMetrics?.industry || industries[0]!, storedMetrics, dbMaterials)
      : null;
  const stepRaw = setupRow.current_step;
  const currentStep: 1 | 2 | 3 = stepRaw === 3 ? 3 : stepRaw === 2 ? 2 : 1;

  return {
    companyId: company.id,
    companyName: company.name,
    industry,
    plannedBranchCount,
    useRegionalManagers: setupRow.setup_completed ? regions.length > 0 : Boolean(setupRow.use_regional_managers),
    regions,
    setupRevision: setupRow.updated_at,
    useBranchManagers: !legacyPreset && Boolean(setupRow.use_branch_managers),
    otherCapacityLabel: typeof setupRow.other_capacity_label === "string" ? setupRow.other_capacity_label : "",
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
  if (!form.branches.trim() || !Number.isInteger(parsedBranches) || parsedBranches < 1) {
    errors.branches = "Bitte geben Sie mindestens 1 Standort als ganze Zahl an.";
  }

  return errors;
}

export async function loadCompanySetup(companyId: string, fallbackName: string): Promise<CompanySetupState> {
  const [companyRes, setupRes, branchesRes, materialsRes] = await Promise.all([
    supabase.from("companies").select("id, name").eq("id", companyId).single(),
    supabase.from("company_setup").select("*").eq("company_id", companyId).maybeSingle(),
    supabase
      .from("branches")
      .select("id, company_id, name, city, postal_code, area_sqm, capacity_counts, created_at")
      .eq("company_id", companyId)
      .order("created_at", { ascending: true })
      .order("name", { ascending: true }),
    supabase
      .from("materials")
      .select("id, company_id, name, unit, active")
      .eq("company_id", companyId)
      .order("created_at", { ascending: true })
      .order("name", { ascending: true }),
  ]);

  if (companyRes.error && !fallbackName) {
    throw new Error("Unternehmensdaten konnten nicht geladen werden.");
  }
  if (setupRes.error) {
    throw new Error("Einrichtungsstand konnte nicht geladen werden.");
  }
  if (branchesRes.error) {
    throw new Error("Standorte konnten nicht geladen werden.");
  }
  if (materialsRes.error) {
    throw new Error("Kennzahlen konnten nicht geladen werden.");
  }

  const company: DbCompanyRow = companyRes.data
    ? { id: companyRes.data.id, name: companyRes.data.name }
    : { id: companyId, name: fallbackName };

  return resolveInitialCompanySetup(
    company,
    (setupRes.data as DbCompanySetupRow | null) ?? null,
    (branchesRes.data ?? []) as DbBranchRow[],
    (materialsRes.data ?? []) as DbMaterialRow[],
  );
}

function serializeBranchPlan(branches: CompanySetupBranch[], regions?: CompanyRegion[]): NonNullable<Json> {
  const drafts = branches
    .filter((b) => !b.persisted)
    .map((b) => ({
      id: b.id,
      name: b.name,
      city: b.city,
      postalCode: b.postalCode ?? "",
      area: b.area,
      counts: b.counts,
    }));
  // An explicit empty plan distinguishes a saved zero from the old array-only format.
  return regions ? { drafts, regions: normalizeRegions(regions, branches) } : drafts;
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
  if (trimmedName !== state.companyName) {
    const { error: companyError } = await supabase
      .from("companies")
      .update({ name: trimmedName })
      .eq("id", state.companyId);
    if (companyError) throw new Error("Der Unternehmensname konnte nicht gespeichert werden.");
  }

  const persistedRows: DbBranchRow[] = state.branches
    .filter((b) => b.persisted)
    .map((b) => ({
      id: b.id,
      company_id: state.companyId,
      name: b.name,
      city: b.city || null,
      postal_code: b.postalCode ?? null,
      area_sqm: b.area.trim() ? toNumber(b.area) : null,
      capacity_counts: b.counts,
    }));
  const unsavedDrafts = (input.organization?.branches ?? state.branches).filter((b) => !b.persisted);
  const nextBranches = mergePersistedAndDraftBranches(persistedRows, unsavedDrafts, input.plannedBranchCount);
  const nextStep: 1 | 2 | 3 = state.setupCompleted ? state.currentStep : 2;

  const regions = input.useRegionalManagers
    ? normalizeRegions(input.organization?.regions ?? state.regions, nextBranches)
        .map(region => ({ ...region, name: region.name.trim() }))
    : [];
  const values = {
    industry: input.industry,
    planned_branch_count: input.plannedBranchCount,
    use_regional_managers: input.useRegionalManagers,
    use_branch_managers: input.useBranchManagers,
    other_capacity_label: state.otherCapacityLabel,
    branch_drafts: serializeBranchPlan(nextBranches, regions),
    current_step: nextStep,
    setup_completed: state.setupCompleted,
  };

  // A stale settings form must not silently overwrite a newer distribution or new site.
  const setup = supabase.from("company_setup");
  const write = state.setupCompleted && state.setupRevision
    ? setup.update(values).eq("company_id", state.companyId).eq("updated_at", state.setupRevision)
    : setup.upsert({ company_id: state.companyId, ...values }, { onConflict: "company_id" });
  const { data, error } = await write.select("updated_at").maybeSingle();
  if (error) throw new Error("Die Unternehmensdaten konnten nicht gespeichert werden.");
  if (!data) throw new Error("Die Einstellungen wurden zwischenzeitlich geändert. Bitte laden Sie die Seite neu.");

  return {
    ...state,
    companyName: trimmedName,
    industry: input.industry,
    plannedBranchCount: input.plannedBranchCount,
    useRegionalManagers: input.useRegionalManagers,
    useBranchManagers: input.useBranchManagers,
    branches: nextBranches,
    regions,
    setupRevision: data.updated_at,
    currentStep: nextStep,
    hasSavedSetupRow: true,
  };
}

export async function saveCompanyStep2Draft(
  state: CompanySetupState,
  branches: CompanySetupBranch[],
  otherCapacityLabel: string,
  plannedBranchCount: number,
): Promise<CompanySetupState> {
  const { error } = await supabase.from("company_setup").upsert(
    {
      company_id: state.companyId,
      industry: state.industry,
      planned_branch_count: plannedBranchCount,
      use_regional_managers: state.useRegionalManagers,
      use_branch_managers: state.useBranchManagers,
      other_capacity_label: otherCapacityLabel.trim(),
      branch_drafts: serializeBranchPlan(branches, state.regions),
      current_step: state.setupCompleted ? state.currentStep : 2,
      setup_completed: state.setupCompleted,
    },
    { onConflict: "company_id" },
  );
  if (error) throw new Error("Der Standortentwurf konnte nicht gespeichert werden.");

  return {
    ...state,
    plannedBranchCount,
    otherCapacityLabel: otherCapacityLabel.trim(),
    branches,
    currentStep: state.setupCompleted ? state.currentStep : 2,
    hasSavedSetupRow: true,
  };
}

export async function saveCompanyBranch(state: CompanySetupState, branch: CompanySetupBranch): Promise<CompanySetupBranch> {
  const postalCode = resolvedPostalCode(branch.city, branch.postalCode);
  if (!postalCode && (postalOptions(branch.city).length > 1 || branch.postalCode)) throw new Error(`Bitte die PLZ für „${branch.name}“ auswählen oder prüfen.`);
  const values = {
    postal_code: postalCode || null,
    city: branch.city.trim(),
    area_sqm: toNumber(branch.area),
    capacity_counts: serializeCapacityCounts(branch.counts, state.industry),
  };
  const query = branch.persisted
    ? supabase.from("branches").update(values).eq("id", branch.id).eq("company_id", state.companyId)
    : supabase.from("branches").insert({
        ...values, company_id: state.companyId, name: branch.name.trim(),
        ...(/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(branch.id) ? { id: branch.id } : {}),
      });
  const { data, error } = await query.select("id,name,city,postal_code,area_sqm,capacity_counts").single();
  if (error || !data) throw new Error(`Standort „${branch.name}“ konnte nicht gespeichert werden.`);
  return {
    id: data.id, name: data.name, city: data.city ?? "", postalCode: data.postal_code ?? "", area: String(data.area_sqm ?? ""),
    counts: parseCapacityCounts(data.capacity_counts), persisted: true,
  };
}

// The settings page saves one card at a time. Leave all other card drafts untouched.
export async function saveBranchSettings(state: CompanySetupState, count: number, label: string) {
  const changes = {
    ...(count !== state.plannedBranchCount && { planned_branch_count: count }),
    ...(state.industry === "Sonstige Branche" && label.trim() !== state.otherCapacityLabel
      && { other_capacity_label: label.trim() }),
  };
  if (!Object.keys(changes).length) return;
  const { data, error } = await supabase.from("company_setup")
    .update(changes)
    .eq("company_id", state.companyId)
    .select("company_id")
    .maybeSingle();
  if (error || !data) {
    throw new Error("Der Standort wurde gespeichert. Bitte erneut speichern, um die Unternehmensangaben zu aktualisieren.");
  }
}

export async function saveCompanyStep2Complete(
  state: CompanySetupState,
  branches: CompanySetupBranch[],
  otherCapacityLabel: string,
): Promise<CompanySetupState> {
  const validation = validateBranches({ branches, otherLabel: otherCapacityLabel }, state.industry);
  if (Object.keys(validation).length > 0) {
    throw new Error("Bitte prüfen Sie die markierten Standortangaben.");
  }

  const persistedBranches: CompanySetupBranch[] = [];

  for (const branch of branches) {
    persistedBranches.push(await saveCompanyBranch(state, branch));
  }

  const nextStep: 1 | 2 | 3 = 3;
  const { error: setupError } = await supabase.from("company_setup").upsert(
    {
      company_id: state.companyId,
      industry: state.industry,
      planned_branch_count: persistedBranches.length,
      use_regional_managers: state.useRegionalManagers,
      use_branch_managers: state.useBranchManagers,
      other_capacity_label: otherCapacityLabel.trim(),
      branch_drafts: serializeBranchPlan(persistedBranches, state.regions),
      current_step: nextStep,
      setup_completed: state.setupCompleted,
    },
    { onConflict: "company_id" },
  );
  if (setupError) throw new Error("Der Einrichtungsstand konnte nicht gespeichert werden.");

  return {
    ...state,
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
    ...base.items.filter(item => item.group !== section),
    ...source.items.filter(item => item.group === section),
  ];
  return { ...base, groups, items };
}

export async function saveCompanyStep3Complete(
  state: CompanySetupState,
  config: CompanySetupMetricConfig,
  section?: MetricSection,
): Promise<CompanySetupState> {
  const selected = section
    ? withMetricSection({ industry: config.industry, groups: config.groups, items: [] }, config, section)
    : config;
  const metricError = validateMetrics(selected);
  if (metricError) throw new Error(metricError);

  let revision: string | undefined;
  if (section) {
    // All sections share one JSON column. Keep changes from other editors and
    // guard the read-modify-write against a concurrent update.
    const { data, error } = await supabase.from("company_setup")
      .select("metric_config,updated_at")
      .eq("company_id", state.companyId).maybeSingle();
    if (error || (!data && state.hasSavedSetupRow)) {
      throw new Error("Die gespeicherten Kennzahlen konnten nicht geladen werden.");
    }
    revision = data?.updated_at;
    const saved = parseStoredMetricConfig(data?.metric_config) ?? state.metrics ??
      defaultMetrics(state.industry || industries[0]!);
    config = withMetricSection(saved, selected, section);
  }

  const updatedItems: CompanySetupMetricItem[] = [];

  for (const item of config.items) {
    if (section && item.group !== section) {
      updatedItems.push(item);
      continue;
    }
    const isEffectiveActive = Boolean(config.groups[item.group] && item.active);
    if (item.materialId) {
      const { error } = await supabase
        .from("materials")
        .update({ active: isEffectiveActive })
        .eq("id", item.materialId)
        .eq("company_id", state.companyId);
      if (error) throw new Error(`Der Artikel „${item.name}“ konnte nicht aktualisiert werden.`);
      updatedItems.push({ ...item, unit: item.unit.trim() });
    } else if (isEffectiveActive) {
      const { data, error } = await supabase
        .from("materials")
        .insert({
          company_id: state.companyId,
          name: item.name.trim(),
          unit: item.unit.trim(),
          active: true,
        })
        .select("id")
        .single();
      if (error || !data) throw new Error(`Der Artikel „${item.name}“ konnte nicht gespeichert werden.`);
      updatedItems.push({ ...item, name: item.name.trim(), unit: item.unit.trim(), materialId: data.id });
    } else {
      updatedItems.push({ ...item });
    }
  }

  const nextConfig: CompanySetupMetricConfig = {
    ...config,
    groups: { ...config.groups },
    items: updatedItems,
  };

  const savedUnits = new Map(state.metrics?.items.map(item => [item.materialId, item.unit]));
  const storedItems = updatedItems.map(item => {
    if (section && item.group !== section) {
      return item.materialId ? { ...item, expectedUnit: item.unit } : item;
    }
    const expectedUnit = item.materialId && savedUnits.get(item.materialId);
    if (!expectedUnit) return item;
    if (expectedUnit !== item.unit && !Object.hasOwn(item.pastPrices ?? {}, expectedUnit)) {
      item.pastPrices = { ...item.pastPrices, [expectedUnit]: { standard: "", branches: {} } };
    }
    return { ...item, expectedUnit };
  });
  const metricConfig = { ...nextConfig, items: storedItems } as unknown as Json;
  if (section && revision) {
    const { data, error } = await supabase.from("company_setup")
      .update({ metric_config: metricConfig })
      .eq("company_id", state.companyId)
      .eq("updated_at", revision)
      .select("company_id").maybeSingle();
    if (error?.code === "40001" || (!error && !data)) {
      throw new Error("Die Kennzahlen wurden zwischenzeitlich geändert. Bitte laden Sie die Seite neu.");
    }
    if (error) throw new Error("Die Änderungen konnten nicht gespeichert werden.");
    return { ...state, metrics: nextConfig };
  }
  const { error: setupError } = await supabase.from("company_setup").upsert(
    {
      company_id: state.companyId,
      industry: state.industry,
      planned_branch_count: state.plannedBranchCount ?? state.branches.length,
      use_regional_managers: state.useRegionalManagers,
      use_branch_managers: state.useBranchManagers,
      other_capacity_label: state.otherCapacityLabel,
      branch_drafts: serializeBranchPlan(state.branches, state.regions ?? []),
      metric_config: metricConfig,
      current_step: 3,
      setup_completed: true,
      completed_at: new Date().toISOString(),
    },
    { onConflict: "company_id" },
  );
  if (setupError?.code === "40001") throw new Error("Die Einheit wurde zwischenzeitlich geändert. Bitte laden Sie die Kennzahlen neu.");
  if (setupError) throw new Error("Die Einrichtung konnte nicht abgeschlossen werden.");

  return {
    ...state,
    metrics: nextConfig,
    currentStep: 3,
    setupCompleted: true,
    hasSavedSetupRow: true,
  };
}
