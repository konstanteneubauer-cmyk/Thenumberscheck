import { createElement, type ReactNode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { loadAdminTeam } from "@/lib/team-access";
import { TeamPage } from "@/routes/team";
import { AdminLeaderAlias } from "@/components/admin-leader-alias";

const rpc = vi.hoisted(() => vi.fn());
const view = vi.hoisted(() => vi.fn());
vi.mock("@/integrations/supabase/client", () => ({ supabase: { rpc } }));
vi.mock("@/components/admin-company-view", () => ({
  useAdminCompanyView: view,
  CompanyLink: () => null,
}));
vi.mock("@/components/app-shell", () => ({
  AppShell: ({ children }: { children: ReactNode }) => children,
}));
vi.mock("@tanstack/react-router", () => ({
  createFileRoute: () => () => ({}),
  useNavigate: () => vi.fn(),
  Link: () => null,
}));

const companyId = "11111111-1111-4111-8111-111111111111";
const otherId = "22222222-2222-4222-8222-222222222222";
const branch = {
  id: "33333333-3333-4333-8333-333333333333",
  company_id: companyId,
  name: "Nord",
  city: "Thale",
  postal_code: "06502",
};
const reader = {
  user_id: "44444444-4444-4444-8444-444444444444",
  branch_id: branch.id,
  branch_name: branch.name,
  alias: "Alice.Test.Firma.Thale",
  active: true,
  must_change_password: false,
  created_at: null,
  revoked_at: null,
};
const team = {
  company: { id: companyId, name: "Firma" },
  branches: [branch],
  readers: [reader],
  leader_alias: "Firma.Chef",
};

beforeEach(() => {
  rpc.mockReset().mockResolvedValue({ data: team, error: null });
  view.mockReturnValue({ userId: "admin", companyId, companyName: team.company.name });
});
afterEach(cleanup);

describe("admin company team", () => {
  it("uses the selected company's lead alias without mounting a personal editor", async () => {
    const client = new QueryClient();
    const panel = (id: string) =>
      createElement(
        QueryClientProvider,
        { client },
        createElement(AdminLeaderAlias, { companyId: id }),
      );
    const page = render(panel(companyId));
    const input = await screen.findByLabelText("Benutzername");
    expect(input).toHaveValue(team.leader_alias);
    expect(input).toHaveAttribute("readonly");
    expect(screen.queryByRole("button")).toBeNull();
    page.rerender(panel(otherId));
    expect(screen.queryByLabelText("Benutzername")).toBeNull();
    expect(rpc).toHaveBeenCalledTimes(1);
    expect(rpc).toHaveBeenCalledWith("tnc_admin_team_workspace", { p_company_id: companyId });
  });

  it.each([
    { company: { id: otherId, name: "Fremd" } },
    { branches: [{ ...branch, company_id: otherId }] },
    { readers: [{ ...reader, branch_id: otherId }] },
    { readers: [{ ...reader, branch_name: "Fremd" }] },
  ])("rejects mismatched team data", async (changes) => {
    rpc.mockResolvedValue({ data: { ...team, ...changes }, error: null });
    await expect(loadAdminTeam(companyId)).rejects.toThrow("Unternehmenszuordnung");
  });

  it("allows inspection, keeps credentials disabled and clears the team on company change", async () => {
    const page = render(createElement(TeamPage));
    const name = await screen.findByRole("button", { name: "Alice Test" });
    expect(screen.getByText(/Firma.Chef/)).toBeVisible();
    expect(screen.getByRole("combobox", { name: "Nach Standort filtern" })).toBeEnabled();
    fireEvent.click(name);
    expect(screen.getByText(reader.alias)).toBeVisible();
    for (const action of ["Ableser hinzufügen", "Kennwort neu vergeben", "Löschen"])
      expect(screen.getByRole("button", { name: action })).toBeDisabled();
    expect(rpc).toHaveBeenCalledTimes(1);
    expect(rpc).toHaveBeenCalledWith("tnc_admin_team_workspace", { p_company_id: companyId });

    view.mockReturnValue({ userId: "admin", companyId: otherId, companyName: "Andere Firma" });
    rpc.mockResolvedValue({ data: null, error: { code: "42501" } });
    page.rerender(createElement(TeamPage));
    expect(screen.queryByText(reader.alias)).toBeNull();
    expect(screen.queryByText(/Firma.Chef/)).toBeNull();
    expect(await screen.findByRole("alert")).toHaveTextContent("keine Berechtigung");
    expect(rpc).toHaveBeenCalledTimes(2);
    expect(rpc).toHaveBeenLastCalledWith("tnc_admin_team_workspace", { p_company_id: otherId });
  });
});
