import { cleaningIndustry, type SiteUsage } from "./cleaning-sites";
import { countedUnit, materialPriceUnit } from "./material-unit";
import { priceError, type Tariff, type UtilityPrices } from "./utility-prices";
import { companySchema, draftKey, industries, type Company } from "./demo";

/** Local-first setup data. Everything stays in this browser's localStorage. */
export const branchesKey = "tnc-setup-branches";
export const metricsKey = "tnc-setup-metrics";
export const completeKey = "tnc-setup-complete";

export type Denominator = { key: string; label: string; min: 0 | 1; optional?: boolean };
export type BranchDraft = SiteUsage & {
  id: string;
  name: string;
  city: string;
  area: string;
  counts: Record<string, string>;
};
export type BranchStore = { branches: BranchDraft[]; otherLabel: string };
export type MetricGroup = "strom" | "wasser" | "betriebsmittel" | "zusatz";
export type MetricItem = {
  pastPrices?: Record<string, Tariff>;
  tariff?: Tariff;
  id: string;
  group: "betriebsmittel" | "zusatz";
  name: string;
  unit: string;
  active: boolean;
  custom?: boolean;
};
export type MetricConfig = {
  prices?: UtilityPrices;
  industry: string;
  groups: Record<MetricGroup, boolean>;
  items: MetricItem[];
};

export const units = [
  "Stück",
  "Rollen",
  "Großrollen",
  "Pakete",
  "Packungen",
  "Kartons",
  "Flaschen",
  "Kanister",
  "Gebinde",
  "Kisten",
  "Boxen",
  "Säcke",
  "Beutel",
  "Eimer",
  "Liter",
  "kg",
];
export const groupLabels: Record<MetricGroup, { title: string; text: string }> = {
  strom: { title: "Strom", text: "Verbrauch in kWh" },
  wasser: { title: "Wasser", text: "Verbrauch in m³" },
  betriebsmittel: { title: "Betriebsmittel", text: "z. B. Toilettenpapier, Reinigungsmittel" },
  zusatz: {
    title: "Branchenspezifische Zusatzartikel",
    text: "Artikel, die nur in Ihrer Branche anfallen",
  },
};

export function denominatorsFor(industry: string, otherLabel = ""): Denominator[] {
  const capacity = industryCapacity(industry, otherLabel);
  const required = industry === "Kindergarten / Kita" || industry === "Pflege / Altenheim";
  return [...capacity, { key: "staff", label: "Angestellte", min: 0, optional: !required }];
}

export function industryCapacity(industry: string, otherLabel: string): Denominator[] {
  switch (industry) {
    case "Fitnessstudio":
      return [{ key: "members", label: "Mitglieder", min: 0 }];
    case "Restaurant / Gastronomie":
    case "Bäckerei / Café":
      return [{ key: "seats", label: "Sitzplätze", min: 0 }];
    case "Kindergarten / Kita":
      return [{ key: "children", label: "Angemeldete Kinder", min: 0 }];
    case "Pflege / Altenheim":
      return [{ key: "residents", label: "Bewohner", min: 0 }];
    case "Hotel / Pension":
      return [
        { key: "rooms", label: "Zimmer", min: 1 },
        { key: "beds", label: "Betten (optional)", min: 0, optional: true },
      ];
    case "Reinigung / Gebäudereinigung":
      return [];
    case "Physiotherapie / Reha":
      return [{ key: "places", label: "Behandlungsplätze", min: 1 }];
    default:
      return [{ key: "other", label: otherLabel.trim() || "Vergleichsgröße", min: 0 }];
  }
}

function newId() {
  try {
    return crypto.randomUUID();
  } catch {
    return `f-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
  }
}
export function emptyBranch(): BranchDraft {
  return { id: newId(), name: "", city: "", area: "", counts: {} };
}

/** Matches the requested count where possible without discarding entered values. */
export function prepareBranches(stored: BranchStore | null, count: number): BranchStore {
  const base = stored ?? { branches: [], otherLabel: "" };
  const branches = [...base.branches];
  for (let index = branches.length - 1; index >= 0 && branches.length > count; index--) {
    const branch = branches[index];
    if (!branch) continue;
    const values = [branch.name, branch.city, branch.area, ...Object.values(branch.counts)];
    if (values.every((value) => !value.trim())) branches.splice(index, 1);
  }
  while (branches.length < count) branches.push(emptyBranch());
  return { ...base, branches };
}

// Location inputs use German grouping. Ungrouped decimal points still work, e.g. 25.5.
const germanGrouping = /^[1-9]\d{0,2}(?:\.\d{3})+(?:,\d+)?$/;
export function toNumber(input: string): number {
  const raw = input.trim();
  if (germanGrouping.test(raw)) return Number(raw.replaceAll(".", "").replace(",", "."));
  if (!/^(?:\d+|\d*[.,]\d+)$/.test(raw)) return Number.NaN;
  return Number(raw.replace(",", "."));
}

// A stored numeric 1.234 m² must re-open as "1,234", never as 1234 m².
const branchFormat = new Intl.NumberFormat("de-DE", {
  useGrouping: false,
  maximumSignificantDigits: 21,
});
export function branchNumberInput(value: number | null): string {
  return value === null ? "" : branchFormat.format(value);
}

export function validateBranch(branch: BranchDraft, industry: string): Record<string, string> {
  const errors: Record<string, string> = {};
  if (branch.name.trim().length < 2) errors["name"] = "Bitte geben Sie einen Standortnamen ein.";
  if (branch.city.trim().length < 2) errors["city"] = "Bitte geben Sie einen Ort ein.";
  const area = toNumber(branch.area);
  if (
    (branch.area.trim() ||
      industry !== cleaningIndustry ||
      branch.cleaningSite?.kind === "warehouse") &&
    (!Number.isFinite(area) || area <= 0)
  )
    errors["area"] = "Bitte geben Sie eine Fläche größer als 0 an.";
  for (const d of denominatorsFor(industry)) {
    const value = branch.counts[d.key] ?? "";
    if (d.optional && value.trim() === "") continue;
    const count = toNumber(value);
    if (!Number.isSafeInteger(count) || count < d.min)
      errors[d.key] =
        d.min === 1
          ? "Bitte geben Sie eine ganze Zahl ab 1 an."
          : "Bitte geben Sie eine ganze Zahl ab 0 an.";
  }
  return errors;
}
export function validateBranches(store: BranchStore, industry: string) {
  const result: Record<string, Record<string, string>> = {};
  for (const b of store.branches) {
    const e = validateBranch(b, industry);
    if (Object.keys(e).length) result[b.id] = e;
  }
  if (industry === "Sonstige Branche" && store.otherLabel.trim().length < 2)
    result["_label"] = { otherLabel: "Bitte benennen Sie Ihre Vergleichsgröße." };
  return result;
}

const item = (group: MetricItem["group"], name: string, unit: string): MetricItem => ({
  id: `${group}-${name.toLowerCase().replace(/[^a-zäöüß0-9]+/g, "-")}`,
  group,
  name,
  unit,
  active: true,
});
const extras: Record<string, [string, string][]> = {
  Fitnessstudio: [
    ["Shakes", "Stück"],
    ["Supplements", "Stück"],
  ],
  "Restaurant / Gastronomie": [
    ["Servietten", "Pakete"],
    ["Spülmittel", "Liter"],
  ],
  "Bäckerei / Café": [["Kaffeebecher", "Stück"]],
  "Kindergarten / Kita": [["Windeln", "Pakete"]],
  "Pflege / Altenheim": [["Inkontinenzmaterial", "Pakete"]],
  "Hotel / Pension": [["Gästeseife", "Stück"]],
  "Physiotherapie / Reha": [["Massageöl", "Liter"]],
};
export function defaultMetrics(industry: string): MetricConfig {
  const zusatz = (extras[industry] ?? []).map(([n, u]) => item("zusatz", n, u));
  return {
    industry,
    groups: { strom: true, wasser: true, betriebsmittel: true, zusatz: zusatz.length > 0 },
    items: [
      item("betriebsmittel", "Toilettenpapier", "Rollen"),
      item("betriebsmittel", "Papierhandtücher", "Pakete"),
      item("betriebsmittel", "Reinigungsmittel", "Liter"),
      ...zusatz,
    ],
  };
}
export function enableMetricGroups<T extends MetricConfig>(config: T): T {
  return {
    ...config,
    groups: { strom: true, wasser: true, betriebsmittel: true, zusatz: true },
    items: config.items.map((item) =>
      config.groups[item.group] ? item : { ...item, active: false },
    ),
  };
}
export function customItem(group: MetricItem["group"], name: string, unit: string): MetricItem {
  return { id: newId(), group, name: name.trim(), unit, active: true, custom: true };
}
export function validateMetrics(config: MetricConfig): string | null {
  if (!Object.values(config.groups).some(Boolean))
    return "Bitte wählen Sie mindestens einen Bereich aus.";
  if (
    config.items.some(
      (i) => i.active && config.groups[i.group] && (!i.unit.trim() || i.unit.length > 35),
    )
  )
    return "Bitte für jeden aktiven Artikel eine gültige Erfassungseinheit festlegen.";
  return priceError(config.prices, config.items);
}

/** Demo-free summary for a real company: no report has been submitted yet. */
export function getSetupSummary(store: BranchStore) {
  const total = store.branches.length;
  return { total, complete: 0, missing: total, flagged: 0 };
}

function read(key: string): unknown {
  try {
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}
function write(key: string, value: unknown) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
    return true;
  } catch {
    return false;
  }
}

/** Reads the company draft, including the older string-based form shape. */
export function loadCompany(): Company | null {
  const result = companySchema.safeParse(read(draftKey));
  return result.success ? result.data : null;
}
export function saveCompanyCount(company: Company, branches: number) {
  write(draftKey, {
    name: company.name,
    industry: company.industry,
    branches: String(branches),
    regional: company.regional,
  });
}
export function loadBranches(): BranchStore | null {
  const raw = read(branchesKey) as BranchStore | null;
  if (!raw || !Array.isArray(raw.branches)) return null;
  return {
    otherLabel: typeof raw.otherLabel === "string" ? raw.otherLabel : "",
    branches: raw.branches
      .filter((b) => b && typeof b.id === "string")
      .map((b) => ({
        id: b.id,
        name: String(b.name ?? ""),
        city: String(b.city ?? ""),
        area: String(b.area ?? ""),
        counts: typeof b.counts === "object" && b.counts ? b.counts : {},
      })),
  };
}
export const saveBranches = (store: BranchStore) => write(branchesKey, store);
export function loadMetrics(): MetricConfig | null {
  const raw = read(metricsKey) as MetricConfig | null;
  if (
    !raw ||
    typeof raw.groups !== "object" ||
    !Array.isArray(raw.items) ||
    !industries.includes(raw.industry)
  )
    return null;
  return raw;
}
export const saveMetrics = (config: MetricConfig) => write(metricsKey, config);
export const markComplete = () => write(completeKey, true);

export type SetupState =
  | { status: "none" }
  | { status: "incomplete"; company: Company; next: "/filialen" | "/kennzahlen" }
  | { status: "complete"; company: Company; branches: BranchStore; metrics: MetricConfig };

/** Decides what the dashboard may show; never falls back to demo data. */
export function resolveSetup(
  company: Company | null,
  branches: BranchStore | null,
  metrics: MetricConfig | null,
  complete: boolean,
): SetupState {
  if (!company) return { status: "none" };
  if (
    !branches ||
    branches.branches.length === 0 ||
    Object.keys(validateBranches(branches, company.industry)).length
  )
    return { status: "incomplete", company, next: "/filialen" };
  if (!complete || !metrics || validateMetrics(metrics))
    return { status: "incomplete", company, next: "/kennzahlen" };
  return { status: "complete", company, branches, metrics };
}
export function loadSetup(): SetupState {
  return resolveSetup(loadCompany(), loadBranches(), loadMetrics(), read(completeKey) === true);
}

export function changeMaterialUnit<T extends MetricItem>(item: T, unit: string): T {
  const previous = item.unit.trim();
  const target = unit.trim();
  const same = countedUnit(1, previous) === countedUnit(1, target);
  if (same && (!item.tariff || !item.pastPrices)) return { ...item, unit };

  // Keep exactly one tariff for each packaging unit when switching back. Leaving
  // a stale copy in pastPrices would prevent correcting an incomplete price.
  const pastPrices = { ...item.pastPrices };
  const key = materialPriceUnit(item, target);
  const price = Object.hasOwn(pastPrices, key) ? pastPrices[key] : undefined;
  for (const name of [target, ...(item.tariff ? [previous] : [])]) {
    delete pastPrices[countedUnit(1, name)];
    delete pastPrices[countedUnit(2, name)];
  }
  // Legacy saves can include an obsolete copy of the active unit's tariff.
  // Keep the editable price on reload, even when only the spelling changed.
  if (same) return { ...item, unit, pastPrices };
  const next = {
    ...item,
    unit,
    pastPrices: item.tariff && previous ? { ...pastPrices, [previous]: item.tariff } : pastPrices,
  };
  if (price) next.tariff = price;
  else delete next.tariff;
  return next;
}
