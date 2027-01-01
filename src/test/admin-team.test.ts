import { createElement, type ReactNode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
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

  it("refreshes the team and the read-only leader alias together without losing the location filter or expanded row", async () => {
    const client = new QueryClient();
    const otherBranch = { ...branch, id: otherId, name: "West" };
    const otherReader = {
      ...reader,
      branch_id: otherId,
      branch_name: otherBranch.name,
      alias: "Berta.Beispiel.Firma.Thale",
    };
    const current = { ...team, branches: [branch, otherBranch], readers: [reader, otherReader] };
    rpc.mockResolvedValue({ data: current, error: null });
    render(
      createElement(
        QueryClientProvider,
        { client },
        createElement(TeamPage),
        createElement(AdminLeaderAlias, { companyId }),
      ),
    );
    const filter = await screen.findByRole("combobox", { name: "Nach Standort filtern" });
    HTMLElement.prototype.scrollIntoView ??= () => {};
    fireEvent.keyDown(filter, { key: "Enter" });
    fireEvent.click(await screen.findByRole("option", { name: "06502 Thale · Nord" }));
    fireEvent.click(screen.getByRole("button", { name: "Alice Test" }));
    expect(screen.getByText(reader.alias)).toBeVisible();
    expect(screen.getByLabelText("Benutzername")).toHaveValue(team.leader_alias);
    expect(rpc).toHaveBeenCalledTimes(1);

    const updated = { ...reader, alias: "Alice.Neu.Firma.Thale" };
    rpc.mockResolvedValue({
      data: { ...current, readers: [updated, otherReader], leader_alias: "Leitung.Neu" },
      error: null,
    });
    await act(async () => {
      await client.invalidateQueries({ queryKey: ["tnc-admin-team", "admin", otherId] });
    });
    expect(rpc).toHaveBeenCalledTimes(1);
    const refresh = () =>
      act(async () => {
        await client.invalidateQueries({ queryKey: ["tnc-admin-team", "admin", companyId] });
      });
    await refresh();
    expect(await screen.findByText(updated.alias)).toBeVisible();
    expect(screen.queryByRole("button", { name: "Berta Beispiel" })).toBeNull();
    expect(screen.getByLabelText("Benutzername")).toHaveValue("Leitung.Neu");
    expect(rpc).toHaveBeenCalledTimes(2);

    rpc.mockResolvedValue({ data: null, error: { code: "42501" } });
    await refresh();
    expect(await screen.findByText("Team nicht verfügbar")).toBeVisible();
    expect(screen.queryByLabelText("Benutzername")).toBeNull();
    expect(screen.queryByText(updated.alias)).toBeNull();
    expect(screen.queryByText(/Leitung.Neu/)).toBeNull();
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
    const client = new QueryClient();
    const renderTeam = () =>
      createElement(QueryClientProvider, { client }, createElement(TeamPage));
    const page = render(renderTeam());
    const name = await screen.findByRole("button", { name: "Alice Test" });
    expect(screen.getByText(/Firma.Chef/)).toBeVisible();
    expect(screen.getByRole("combobox", { name: "Nach Standort filtern" })).toBeEnabled();
    fireEvent.click(name);
    expect(screen.getByText(reader.alias)).toBeVisible();
    for (const action of ["Ablesende hinzufügen", "Kennwort neu vergeben", "Löschen", "Alice Test bearbeiten"])
      expect(screen.getByRole("button", { name: action })).toBeDisabled();
    expect(rpc).toHaveBeenCalledTimes(1);
    expect(rpc).toHaveBeenCalledWith("tnc_admin_team_workspace", { p_company_id: companyId });

    view.mockReturnValue({ userId: "admin", companyId: otherId, companyName: "Andere Firma" });
    rpc.mockResolvedValue({ data: null, error: { code: "42501" } });
    page.rerender(renderTeam());
    expect(screen.queryByText(reader.alias)).toBeNull();
    expect(screen.queryByText(/Firma.Chef/)).toBeNull();
    expect(await screen.findByRole("alert")).toHaveTextContent("keine Berechtigung");
    expect(rpc).toHaveBeenCalledTimes(2);
    expect(rpc).toHaveBeenLastCalledWith("tnc_admin_team_workspace", { p_company_id: otherId });
  });
});
