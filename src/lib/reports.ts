import type { MetricConfig, MetricItem } from "./setup";

/** Purely local prototype — not an authenticated or cross-device reporting service. */
export const reportsKey = "tnc-monthly-reports-v1";
export const selectedBranchKey = "tnc-prototype-selected-branch-v1";

export type ReportStatus = "draft" | "submitted";
export type MonthlyReport = {
  branchId: string;
  month: string;
  water: string;
  electricity: string;
  quantities: Record<string, string>;
  notes: string;
  status: ReportStatus;
  updatedAt: string;
  submittedAt?: string;
};
export type ReportDraft = Pick<MonthlyReport, "branchId" | "month" | "water" | "electricity" | "quantities" | "notes">;

const isMonth = (x: string) => /^\d{4}-(0[1-9]|1[0-2])$/.test(x);
export function monthNow(date = new Date()): string {
  return String(date.getFullYear()) + "-" + String(date.getMonth() + 1).padStart(2, "0");
}
export function monthLabel(month: string) {
  if (!isMonth(month)) return month;
  return new Intl.DateTimeFormat("de-DE", {month:"long", year:"numeric"}).format(new Date(Number(month.slice(0,4)),Number(month.slice(5,7))-1,1));
}
export function emptyReport(branchId: string, month: string): ReportDraft {
  return { branchId, month, water: "", electricity: "", quantities: {}, notes: "" };
}
function isReport(value: unknown): value is MonthlyReport {
  if (!value || typeof value !== "object") return false;
  const r = value as Partial<MonthlyReport>;
  return typeof r.branchId === "string" && isMonth(r.month ?? "") &&
    typeof r.water === "string" && typeof r.electricity === "string" &&
    !!r.quantities && typeof r.quantities === "object" && !Array.isArray(r.quantities) &&
    typeof r.notes === "string" && (r.status === "draft" || r.status === "submitted") &&
    typeof r.updatedAt === "string";
}
export function loadReports(): MonthlyReport[] {
  try {
    const raw = JSON.parse(localStorage.getItem(reportsKey) ?? "[]") as unknown;
    return Array.isArray(raw) ? raw.filter(isReport) : [];
  } catch { return []; }
}
export function loadReport(branchId: string, month: string): MonthlyReport | null {
  return loadReports().find(r => r.branchId === branchId && r.month === month) ?? null;
}
export function reportsForBranch(branchId: string): MonthlyReport[] {
  return loadReports().filter(r => r.branchId === branchId).sort((a,b) => b.month.localeCompare(a.month));
}
/** Only previously submitted meter readings count as the authoritative baseline. */
export function previousReadings(reports: MonthlyReport[], branchId: string, month: string) {
  const prior = reports.filter(r => r.branchId === branchId && r.month < month && r.status === "submitted")
    .sort((a,b) => b.month.localeCompare(a.month));
  return {
    water: prior.find(r => validNumber(r.water))?.water ?? null,
    electricity: prior.find(r => validNumber(r.electricity))?.electricity ?? null,
  };
}
export const validNumber = (x: string) => x.trim() !== "" && /^(?:\d+)(?:[,.]\d+)?$/.test(x.trim()) && Number.isFinite(Number(x.replace(",", ".")));
const numeric = (value: string) => Number(value.replace(",", "."));
const wholeUnits = new Set(["Stück", "Rollen", "Pakete", "Kartons", "Flaschen"]);
export function activeItems(metrics: MetricConfig): MetricItem[] {
  return metrics.items.filter(item => item.active && metrics.groups[item.group]);
}
export function validateReport(draft: ReportDraft, metrics: MetricConfig, previous = {water:null as string|null, electricity:null as string|null}) {
  const issues: Record<string,string> = {};
  if (!draft.branchId || !isMonth(draft.month)) issues["month"] = "Bitte einen gültigen Monat und Standort auswählen.";
  for (const [group, field] of [["wasser","water"], ["strom","electricity"]] as const) {
    if (!metrics.groups[group]) continue;
    const value = draft[field] ?? "";
    if (!validNumber(value)) issues[field] = "Bitte einen gültigen, nicht negativen Zählerstand eingeben.";
    else if (previous[field] !== null && numeric(value) < numeric(previous[field]!)) {
      issues[field] = "Zählerstand kleiner als der vorherige Stand. Zählerwechsel wird noch nicht unterstützt.";
    }
  }
  for (const item of activeItems(metrics)) {
    const value = draft.quantities[item.id] ?? "";
    if (!validNumber(value)) issues[item.id] = "Bitte eine Menge ab 0 eingeben (auch 0 ist zulässig).";
    else if (wholeUnits.has(item.unit) && !Number.isInteger(numeric(value))) {
      issues[item.id] = "Bitte nur ganze " + item.unit + " zählen.";
    }
  }
  if (draft.notes.length > 2000) issues["notes"] = "Bitte maximal 2.000 Zeichen eingeben.";
  return issues;
}
/** Never overwrite a submitted report. Return false on storage failure or locked report. */
export function saveReport(draft: ReportDraft, status: ReportStatus): boolean {
  if (!draft.branchId || !isMonth(draft.month)) return false;
  const current = loadReports();
  if (current.some(r => r.branchId === draft.branchId && r.month === draft.month && r.status === "submitted")) return false;
  const now = new Date().toISOString();
  const report: MonthlyReport = { ...draft, quantities: { ...draft.quantities }, status, updatedAt: now,
    ...(status === "submitted" ? {submittedAt:now} : {}) };
  const saved = [...current.filter(r => r.branchId !== draft.branchId || r.month !== draft.month), report];
  try { localStorage.setItem(reportsKey, JSON.stringify(saved)); return true; } catch { return false; }
}
export function getSelectedBranch(availableIds: string[]): string {
  try {
    const selected = localStorage.getItem(selectedBranchKey);
    if (selected && availableIds.includes(selected)) return selected;
  } catch { /* session-only mode */ }
  return availableIds[0] ?? "";
}
export function setSelectedBranch(id: string) {
  try { localStorage.setItem(selectedBranchKey, id); } catch { /* session-only mode */ }
}
