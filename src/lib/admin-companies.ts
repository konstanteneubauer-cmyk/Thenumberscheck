import { z } from "zod";
import { supabase } from "@/integrations/supabase/client";

const companySchema = z.object({ id: z.string().uuid(), name: z.string() });
const listSchema = z.array(companySchema.extend({ branch_count: z.coerce.number().int().nonnegative() }));
const branchSchema = z.object({ id: z.string().uuid(), company_id: z.string().uuid(), name: z.string(), city: z.string().nullable(), area_sqm: z.coerce.number().nullable() });
const readingSchema = z.object({ id: z.string().uuid(), branch_id: z.string().uuid(), reading_type: z.string(), value: z.coerce.number(), unit: z.string(), recorded_at: z.string(), note: z.string().nullable() });
const workspaceSchema = z.object({ company: companySchema, branches: z.array(branchSchema), readings: z.array(readingSchema) });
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
  if (workspace.company.id !== companyId || workspace.branches.some(branch => branch.company_id !== companyId) || workspace.readings.some(reading => !branchIds.has(reading.branch_id))) {
    throw new Error("Die Unternehmenszuordnung konnte nicht bestätigt werden.");
  }
  return workspace;
}

export async function correctCompany(companyId: string, name: string, client: RpcClient = defaultClient) {
  const cleaned = name.trim();
  if (cleaned.length < 2 || cleaned.length > 120) throw new Error("Bitte einen Unternehmensnamen mit 2 bis 120 Zeichen eingeben.");
  const { error } = await client.rpc("tnc_admin_correct_company", { p_company_id: companyId, p_name: cleaned });
  if (error) throw new Error("Die Korrektur wurde nicht gespeichert. Bitte Berechtigung und Verbindung prüfen.");
}

export async function correctBranch(companyId: string, branchId: string, city: string, area: string, client: RpcClient = defaultClient) {
  const areaValue = area.trim() ? Number(area.trim().replace(",", ".")) : null;
  if (city.trim().length > 80 || (areaValue !== null && (!Number.isFinite(areaValue) || areaValue <= 0 || areaValue > 1_000_000))) throw new Error("Bitte Ort und eine gültige Fläche größer als 0 prüfen.");
  const { error } = await client.rpc("tnc_admin_correct_branch", { p_company_id: companyId, p_branch_id: branchId, p_city: city.trim() || null, p_area_sqm: areaValue });
  if (error) throw new Error("Die Filialkorrektur wurde nicht gespeichert. Bitte Berechtigung und Zuordnung prüfen.");
}