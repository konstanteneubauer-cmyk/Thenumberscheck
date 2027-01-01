import { z } from "zod";
import { supabase } from "@/integrations/supabase/client";
import { readerAliasPattern } from "./personal-alias";

const uuid = z.string().uuid();

export const teamWorkspaceSchema = z.object({
  company: z.object({ id: uuid, name: z.string() }),
  branches: z.array(
    z.object({
      id: uuid,
      name: z.string(),
      city: z.string().nullable(),
      postal_code: z.string().nullable().default(null),
    }),
  ),
  readers: z.array(
    z.object({
      user_id: uuid,
      alias: z.string().nullable(),
      display_name: z.string().nullish(),
      branch_id: uuid,
      branch_name: z.string(),
      active: z.boolean(),
      must_change_password: z.boolean(),
      created_at: z.string().nullable(),
      revoked_at: z.string().nullable(),
    }),
  ),
});

export type TeamWorkspace = z.infer<typeof teamWorkspaceSchema>;
export type TeamReader = TeamWorkspace["readers"][number];

export function readerName(reader?: Pick<TeamReader, "display_name" | "alias">) {
  return (
    reader?.display_name?.trim() ||
    (reader?.alias?.split(".").slice(0, 2).filter(Boolean).join(" ") ?? "")
  );
}

type RenameClient = {
  rpc: (
    fn: "tnc_rename_team_reader",
    args: { p_company_id: string; p_user_id: string; p_name: string; p_expected_name: string },
  ) => PromiseLike<{ error: { code?: string; message: string } | null }>;
};

export async function renameTeamReader(
  companyId: string,
  reader: TeamReader,
  name: string,
  client = supabase as unknown as RenameClient,
) {
  const clean = name.trim();
  if (
    !uuid.safeParse(companyId).success ||
    !uuid.safeParse(reader.user_id).success ||
    !reader.active ||
    reader.revoked_at
  )
    throw new Error("Dieser Ablesezugang ist nicht aktiv.");
  if (!clean || clean.length > 120)
    throw new Error("Bitte einen Namen mit 1 bis 120 Zeichen eingeben.");
  const { error } = await client.rpc("tnc_rename_team_reader", {
    p_company_id: companyId,
    p_user_id: reader.user_id,
    p_name: clean,
    p_expected_name: readerName(reader),
  });
  if (!error) return;
  if (error.code === "42501") throw new Error("Für diesen Ablesezugang fehlt die Berechtigung.");
  if (error.code === "40001")
    throw new Error("Der Name wurde inzwischen geändert. Bitte die Bearbeitung erneut öffnen.");
  if (error.code === "P0001") throw new Error(error.message);
  throw new Error("Der Name konnte nicht gespeichert werden. Bitte erneut versuchen.");
}

const adminTeamSchema = teamWorkspaceSchema.extend({
  leader_alias: z.string().nullable(),
  branches: z.array(teamWorkspaceSchema.shape.branches.element.extend({ company_id: uuid })),
});

type AdminTeamClient = {
  rpc: (
    fn: "tnc_admin_team_workspace",
    args: { p_company_id: string },
  ) => PromiseLike<{ data: unknown; error: unknown }>;
};

export async function loadAdminTeam(
  companyId: string,
  client: AdminTeamClient = supabase as unknown as AdminTeamClient,
): Promise<TeamWorkspace & { leader_alias: string | null }> {
  uuid.parse(companyId);
  const { data, error } = await client.rpc("tnc_admin_team_workspace", { p_company_id: companyId });
  if (error) throw new Error("Team nicht verfügbar oder keine Berechtigung.");
  const result = adminTeamSchema.safeParse(data);
  if (!result.success) throw new Error("Die Teamdaten konnten nicht eindeutig gelesen werden.");
  const { company, branches, readers } = result.data;
  const sites = new Map(branches.map((branch) => [branch.id, branch.name]));
  if (
    company.id !== companyId ||
    sites.size !== branches.length ||
    branches.some((branch) => branch.company_id !== companyId) ||
    readers.some((reader) => sites.get(reader.branch_id) !== reader.branch_name)
  ) {
    throw new Error("Die Unternehmenszuordnung des Teams konnte nicht bestätigt werden.");
  }
  return result.data;
}

export function validateNewReader(
  branchId: string,
  alias: string,
): { branch?: string; alias?: string } {
  const errors: { branch?: string; alias?: string } = {};
  if (!uuid.safeParse(branchId).success)
    errors.branch = "Bitte wählen Sie einen eigenen Standort aus.";
  if (!readerAliasPattern.test(alias.trim()))
    errors.alias = "Bitte einen gültigen Benutzernamen verwenden.";
  return errors;
}

export function readerStatus(reader: Pick<TeamReader, "active" | "must_change_password">): string {
  if (!reader.active) return "Zugriff entzogen";
  return reader.must_change_password ? "Startkennwort offen" : "Aktiv";
}

export async function loadTeamWorkspace(): Promise<TeamWorkspace> {
  const { data, error } = await supabase.rpc("tnc_team_workspace");
  if (error)
    throw new Error("Ihr Team konnte nicht geladen werden. Bitte prüfen Sie Ihre Freigabe.");
  const parsed = teamWorkspaceSchema.safeParse(data);
  if (!parsed.success) throw new Error("Die Teamdaten konnten nicht eindeutig gelesen werden.");
  const workspace = parsed.data;
  for (let offset = 0; offset < workspace.branches.length; offset += 100) {
    const group = workspace.branches.slice(offset, offset + 100);
    const { data: rows, error: addressError } = await supabase
      .from("branches")
      .select("id,postal_code")
      .eq("company_id", workspace.company.id)
      .in(
        "id",
        group.map((b) => b.id),
      );
    if (addressError) throw new Error("Standorte konnten nicht geladen werden.");
    const addresses = new Map(rows.map((row) => [row.id, row.postal_code]));
    for (const branch of group) branch.postal_code = addresses.get(branch.id) ?? null;
  }
  return workspace;
}

type TeamActionResponse = {
  ok?: boolean;
  userId?: string;
  alias?: string;
  startPassword?: string;
  error?: string;
};

export async function invokeTeamAction(
  body:
    | { action: "create"; branchId: string; alias: string }
    | { action: "reset"; userId: string }
    | { action: "prepare-password-change" }
    | { action: "complete-password-change" },
): Promise<TeamActionResponse> {
  const { data: sessionData } = await supabase.auth.getSession();
  const token = sessionData.session?.access_token;
  if (!token) throw new Error("Ihre Sitzung ist abgelaufen. Bitte melden Sie sich erneut an.");
  const endpoint =
    import.meta.env["VITE_TNC_STATIC"] === "true"
      ? "https://thenumberscheck.lovable.app/api/public/team-access"
      : "/api/public/team-access";
  const response = await fetch(endpoint, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
    body: JSON.stringify(body),
  });
  const payload = (await response.json().catch(() => null)) as TeamActionResponse | null;
  if (!response.ok || !payload?.ok) {
    throw new Error(
      payload?.error ||
        "Der Zugang konnte nicht verarbeitet werden. Bitte versuchen Sie es erneut.",
    );
  }
  return payload;
}

export async function createReaderAccess(
  branchId: string,
  alias: string,
): Promise<{ userId: string; alias: string; startPassword: string }> {
  const validation = validateNewReader(branchId, alias);
  if (validation.branch || validation.alias) throw new Error(validation.branch ?? validation.alias);
  const data = await invokeTeamAction({ action: "create", branchId, alias: alias.trim() });
  if (!data.userId || !data.alias || !data.startPassword)
    throw new Error("Der Zugang konnte nicht eindeutig bestätigt werden.");
  return { userId: data.userId, alias: data.alias, startPassword: data.startPassword };
}

export async function resetReaderPassword(
  userId: string,
): Promise<{ userId: string; startPassword: string }> {
  if (!uuid.safeParse(userId).success) throw new Error("Ungültiger Ablesezugang.");
  const data = await invokeTeamAction({ action: "reset", userId });
  if (!data.userId || !data.startPassword)
    throw new Error("Das Startkennwort konnte nicht eindeutig bestätigt werden.");
  return { userId: data.userId, startPassword: data.startPassword };
}

export async function revokeReaderAccess(userId: string): Promise<void> {
  if (!uuid.safeParse(userId).success) throw new Error("Ungültiger Ablesezugang.");
  const { error } = await supabase.rpc("tnc_team_revoke_reader", { p_user_id: userId });
  if (error)
    throw new Error(
      "Der Zugriff konnte nicht entzogen werden. Der Ablesezugang gehört nicht zu Ihrem aktiven Team.",
    );
}

export async function deleteReaderAccess(reader: TeamReader): Promise<void> {
  const { error } = await supabase.rpc("tnc_delete_team_reader", {
    p_branch_id: reader.branch_id,
    p_user_id: reader.user_id,
  });
  if (error) throw error;
}

export async function suggestReaderAlias(branchId: string, base: string): Promise<string> {
  let candidate = base;
  for (let attempt = 0; attempt < 12; attempt++) {
    const { error } = await supabase.rpc("tnc_team_prepare_create", {
      p_branch_id: branchId,
      p_alias: candidate,
    });
    if (!error) return candidate;
    if (!error.message.includes("alias unavailable"))
      throw new Error("Die Verfügbarkeit konnte nicht geprüft werden.");
    const [random] = crypto.getRandomValues(new Uint32Array(1));
    if (random === undefined) break;
    candidate = base + "." + (100000 + (random % 900000));
  }
  throw new Error("Es konnte kein freier Benutzername gefunden werden.");
}
