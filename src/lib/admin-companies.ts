import { z } from "zod";
import { toNumber } from "./setup";
import { supabase } from "@/integrations/supabase/client";
import { resolveInitialCompanySetup } from "@/lib/company-setup";

const companySchema = z.object({ id: z.string().uuid(), name: z.string() });
const listSchema = z.array(companySchema.extend({ branch_count: z.coerce.number().int().nonnegative() }));
const branchSchema = z.object({ id: z.string().uuid(), company_id: z.string().uuid(), name: z.string(), city: z.string().nullable(), postal_code: z.string().nullable().optional(), created_at: z.string().nullable().optional(), area_sqm: z.coerce.number().nullable(), capacity_counts: z.unknown().optional() });
const readingSchema = z.object({ id: z.string().uuid(), branch_id: z.string().uuid(), reading_type: z.string(), value: z.coerce.number(), unit: z.string(), recorded_at: z.string(), note: z.string().nullable() });
const setupSchema = z.object({ company_id: z.string().uuid(), industry: z.string().nullable(), planned_branch_count: z.number().nullable(), use_regional_managers: z.boolean(), use_branch_managers: z.boolean(), other_capacity_label: z.string(), branch_drafts: z.unknown(), metric_config: z.unknown(), current_step: z.number(), setup_completed: z.boolean() });
const materialSchema = z.object({ id: z.string().uuid(), company_id: z.string().uuid(), name: z.string(), unit: z.string(), active: z.boolean() });
const workspaceSchema = z.object({ company: companySchema, branches: z.array(branchSchema), readings: z.array(readingSchema), reading_total: z.number().int().nonnegative(), setup: setupSchema.nullable(), materials: z.array(materialSchema) });
export type AdminCompany = z.infer<typeof listSchema>[number];
export type AdminCompanyWorkspace = z.infer<typeof workspaceSchema>;
export type AdminBranch = AdminCompanyWorkspace["branches"][number];
type RpcClient = { rpc: (fn: string, args?: Record<string, unknown>) => PromiseLike<{ data: unknown; error: unknown }> };
const defaultClient = supabase as unknown as RpcClient;

export function filterCompanies(companies: AdminCompany[], search: string) {
  const term = search.trim().toLocaleLowerCase("de-DE");
  return companies.filter(company => company.name.toLocaleLowerCase("de-DE").includes(term));
}

export async function loadAdminCompanies(client: RpcClient = defaultClient): Promise<AdminCompany[]> {
  const { data, error } = await client.rpc("tnc_admin_list_companies");
  if (error) throw new Error("Die Unternehmen konnten nicht geladen werden. Bitte Berechtigung und Verbindung prüfen.");
  return listSchema.parse(data);
}

export async function loadAdminCompany(companyId: string, client: RpcClient = defaultClient): Promise<AdminCompanyWorkspace> {
  z.string().uuid().parse(companyId);
  const { data, error } = await client.rpc("tnc_admin_company_workspace", { p_company_id: companyId });
  if (error) throw new Error("Unternehmen nicht verfügbar oder keine Berechtigung.");
  const workspace = workspaceSchema.parse(data);
  const branchIds = new Set(workspace.branches.map(branch => branch.id));
  if (workspace.company.id !== companyId || workspace.branches.some(branch => branch.company_id !== companyId) || workspace.readings.some(reading => !branchIds.has(reading.branch_id)) || (workspace.setup !== null && workspace.setup.company_id !== companyId) || workspace.materials.some(material => material.company_id !== companyId) || workspace.reading_total < workspace.readings.length) {
    throw new Error("Die Unternehmenszuordnung konnte nicht bestätigt werden.");
  }
  return workspace;
}

export function adminCompanyDashboardState(workspace: AdminCompanyWorkspace) {
  const setup = workspace.setup ? { ...workspace.setup, branch_drafts: workspace.setup.branch_drafts ?? [], metric_config: workspace.setup.metric_config ?? null } : null;
  // The RPC sorts by name. Match the customer setup order (created_at,
  // then name and ID) without mutating the separate correction list.
  const branches = [...workspace.branches].sort((a, b) =>
    (a.created_at ?? "").localeCompare(b.created_at ?? ""),
  );
  return resolveInitialCompanySetup(workspace.company, setup, branches.map(b => ({ ...b, postal_code: b.postal_code ?? null, created_at: b.created_at ?? null })), workspace.materials);
}

export async function correctCompany(companyId: string, name: string, client: RpcClient = defaultClient) {
  const cleaned = name.trim();
  if (cleaned.length < 2 || cleaned.length > 120) throw new Error("Bitte einen Unternehmensnamen mit 2 bis 120 Zeichen eingeben.");
  const { error } = await client.rpc("tnc_admin_correct_company", { p_company_id: companyId, p_name: cleaned });
  if (error) throw new Error("Die Korrektur wurde nicht gespeichert. Bitte Berechtigung und Verbindung prüfen.");
}

export async function correctBranch(
  companyId: string,
  original: AdminBranch,
  city: string,
  area: string,
  client: RpcClient = defaultClient,
): Promise<AdminBranch> {
  const areaValue = area.trim() ? toNumber(area) : null;
  if (
    city.trim().length > 80 ||
    (areaValue !== null && (!Number.isFinite(areaValue) || areaValue <= 0 || areaValue > 1_000_000))
  )
    throw new Error("Bitte Ort und eine gültige Fläche größer als 0 prüfen.");

  z.string().uuid().parse(companyId);
  if (original.company_id !== companyId)
    throw new Error("Die Unternehmenszuordnung konnte nicht bestätigt werden.");

  // The checked RPC compares and audits the edit in one transaction. Never
  // retry against the old endpoint if the checked procedure isn't available.
  const next = { ...original, city: city.trim() || null, area_sqm: areaValue };
  const { error } = await client.rpc("tnc_admin_correct_branch_checked", {
    p_company_id: companyId,
    p_branch_id: next.id,
    p_city: next.city,
    p_area_sqm: next.area_sqm,
    p_expected_name: original.name,
    p_expected_city: original.city,
    p_expected_area_sqm: original.area_sqm,
  });
  if (error && typeof error === "object" && "code" in error && error.code === "40001")
    throw new Error("Der Standort wurde zwischenzeitlich geändert. Bitte laden Sie die Seite neu.");
  if (error)
    throw new Error(
      "Die Standortkorrektur wurde nicht gespeichert. Bitte Berechtigung und Zuordnung prüfen.",
    );
  return next;
}
