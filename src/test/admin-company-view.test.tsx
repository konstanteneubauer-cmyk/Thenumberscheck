import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, renderHook, screen, within } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import type { ReactNode } from "react";
import {
  AdminCompanyContext,
  adminDestination,
  adminSearch,
  CompanyLink,
} from "@/components/admin-company-view";
import { useJobs } from "@/hooks/use-jobs";
import { CompanyWorkspace } from "@/routes/administrator.unternehmen.$companyId";

const rpc = vi.hoisted(() => vi.fn());
vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    auth: { getUser: async () => ({ data: { user: { id: "admin" } } }) },
    rpc,
  },
}));
vi.mock("@/components/recent-readings", () => ({ ReadingChangeListener: () => null }));
vi.mock("@/components/dashboard-priorities", () => ({
  DashboardPriorities: ({ userId, companyId }: { userId: string; companyId: string }) => (
    <CompanyLink
      to="/uebersichten"
      search={{ monat: "2026-11", bereich: "wasser", standort: "west" }}
    >
      {userId + "/" + companyId}
    </CompanyLink>
  ),
}));
vi.mock("@tanstack/react-router", async (original) => ({
  ...(await original<typeof import("@tanstack/react-router")>()),
  useLocation: () => ({ pathname: "/administrator/unternehmen/test" }),
  useNavigate: () => vi.fn(),
  Link: ({
    to,
    search,
    params,
    children,
  }: {
    to: string;
    search?: Record<string, string>;
    params?: { companyId: string };
    children: ReactNode;
  }) => (
    <a href={to.replace("$companyId", params?.companyId ?? "") + "?" + new URLSearchParams(search)}>
      {children}
    </a>
  ),
}));

const id = "00000000-0000-4000-8000-000000000001";
const other = "00000000-0000-4000-8000-000000000002";
const workspace = {
  company: { id, name: "Testfirma" },
  branches: [],
  readings: [],
  reading_total: 542,
  setup: null,
  materials: [],
};
function view(client: QueryClient, companyId: string, search = {}) {
  return (
    <QueryClientProvider client={client}>
      <CompanyWorkspace key={companyId} companyId={companyId} search={search} />
    </QueryClientProvider>
  );
}

afterEach(() => {
  cleanup();
  rpc.mockReset();
});

it("keeps all seven deputy links and drill-downs in the selected company", async () => {
  rpc.mockImplementation(async (name) => ({
    data: name === "tnc_admin_role" ? "deputy" : workspace,
    error: null,
  }));
  const client = new QueryClient();
  const page = render(view(client, id));
  const drill = await screen.findByRole("link", { name: "admin/" + id });
  const base = "/administrator/unternehmen/" + id + "?";
  expect(drill).toHaveAttribute(
    "href",
    base + "monat=2026-11&bereich=wasser&standort=west&ansicht=uebersichten",
  );
  expect(screen.queryByText(/nicht ausgewertet/i)).toBeNull();
  const nav = within(screen.getByRole("navigation", { name: "Hauptnavigation" }));
  const items = nav.getAllByRole("link");
  expect(items.map((a) => a.textContent)).toEqual([
    "Startseite",
    "Sparpotential",
    "Standortvergleich",
    "Betriebsmittel",
    "Verlauf & Erfassung",
    "Team",
    "Einstellungen",
  ]);
  expect(items.map((a) => a.getAttribute("href"))).toEqual(
    [
      "dashboard",
      "sparpotential",
      "uebersichten",
      "betriebsmittel",
      "ablesungen",
      "team",
      "einstellungen",
    ].map((page) => base + "ansicht=" + page),
  );
  page.rerender(view(client, id, { ansicht: "einstellungen" }));
  expect(screen.getByRole("link", { name: "Kennzahlen festlegen" })).toHaveAttribute(
    "href",
    base + "ansicht=kennzahlen",
  );
  expect(screen.getByRole("link", { name: "Standorte verwalten" })).toHaveAttribute(
    "href",
    base + "ansicht=filialen",
  );
  expect(screen.getByRole("link", { name: "Unternehmen bearbeiten" })).toHaveAttribute(
    "href",
    base + "ansicht=einrichtung",
  );
  expect(screen.getByRole("link", { name: /Zurück zur Unternehmensliste/ })).toHaveAttribute(
    "href",
    "/administrator/unternehmen?",
  );
  expect(rpc).not.toHaveBeenCalledWith("tnc_get_own_login_alias");
  page.rerender(view(client, other));
  expect(screen.queryByText(/Testfirma/)).toBeNull();
  expect(await screen.findByRole("alert")).toHaveTextContent("Unternehmenszuordnung");
  expect(screen.queryByText("Standortvergleich")).toBeNull();
});

it("retains comparison filters but ignores foreign company or role parameters", () => {
  const target = { standort: "west", artikel: "papier", monat: "2026-11" };
  const link = adminDestination(id, "/uebersichten", target);
  expect(link.params.companyId).toBe(id);
  expect(adminSearch({ ...link.search, companyId: other, role: "leitung" })).toEqual({
    ansicht: "uebersichten",
    ...target,
  });
  expect(adminSearch({ ...link.search, ansicht: "team" })).toEqual({ ansicht: "team" });
});

it("lets only the owner inspect plans, actuals and losses inside the customer view", async () => {
  const plan = {
    labor: [{ employeeId: "employee", name: "Anna", hours: 2, rate: 30 }],
    revenue: 120,
    expenses: [],
  };
  rpc.mockImplementation(async (name, args) => {
    if (name === "tnc_admin_role") return { data: "owner", error: null };
    if (name !== "tnc_jobs_workspace") return { data: workspace, error: null };
    const job = {
      date: args.p_month + "-01",
      plan,
      version: 1,
      site: "West",
    };
    return {
      data: {
        companyId: id,
        config: null,
        configVersion: 0,
        rate: null,
        employees: [{ id: "employee", rate: 30, archived: false }],
        jobs: [
          { ...job, id: "done", task: "Catering", actual: { ...plan, revenue: 30 } },
          { ...job, id: "open", task: "Frühstück", actual: null },
        ],
      },
      error: null,
    };
  });
  render(view(new QueryClient(), id, { ansicht: "einsaetze" }));
  const row = await screen.findByRole("button", { name: /Catering/ });
  expect(screen.getByRole("link", { name: "Einsätze" })).toHaveAttribute(
    "href",
    "/administrator/unternehmen/" + id + "?ansicht=einsaetze",
  );
  fireEvent.click(row);
  expect(screen.getByText("Plan-Ist-Vergleich")).toBeVisible();
  expect(screen.getByText(/fehlen zur Kostendeckung/)).toBeVisible();
  expect(
    screen.queryByRole("button", { name: /bearbeiten|verwerfen|planen|erfassen/i }),
  ).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Plan" }));
  expect(screen.queryByText(/fehlen zur Kostendeckung/)).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: /Frühstück/ }));
  expect(
    screen.queryByRole("button", { name: /bearbeiten|verwerfen|planen|erfassen/i }),
  ).toBeNull();
  expect(rpc.mock.calls.filter(([name]) => name === "tnc_jobs_workspace")).toEqual([
    ["tnc_jobs_workspace", { p_company_id: id, p_month: expect.any(String), p_action: null }],
  ]);
});

it.each(["deputy", null])("denies direct job links without an owner role (%s)", async (role) => {
  rpc.mockImplementation(async (name) => {
    if (name !== "tnc_admin_role") return { data: workspace, error: null };
    if (!role) throw new Error("Role unavailable");
    return { data: role, error: null };
  });
  render(
    view(
      new QueryClient(),
      id,
      adminSearch({ ansicht: "einsaetze", role: "owner", canReadJobs: true }),
    ),
  );
  expect(await screen.findByRole("alert")).toHaveTextContent("Keine Berechtigung");
  expect(screen.queryByRole("link", { name: "Einsätze" })).toBeNull();
  expect(rpc.mock.calls.some(([name]) => name === "tnc_jobs_workspace")).toBe(false);
});

it("blocks saves and out-of-scope reloads in the admin jobs hook", async () => {
  const client = new QueryClient();
  const scope = {
    companyId: id,
    userId: "owner",
    companyName: "Test",
    path: "/team",
    canReadJobs: true,
  };
  rpc.mockResolvedValue({
    data: { companyId: id, rate: null, employees: [], jobs: [] },
    error: null,
  });
  const { result, rerender } = renderHook((companyId) => useJobs(companyId), {
    initialProps: id,
    wrapper: ({ children }) => (
      <QueryClientProvider client={client}>
        <AdminCompanyContext.Provider value={scope}>{children}</AdminCompanyContext.Provider>
      </QueryClientProvider>
    ),
  });
  await expect(result.current.save({ kind: "cancel", id: "job", version: 1 })).rejects.toThrow(
    "schreibgeschützt",
  );
  rerender(other);
  result.current.reload();
  expect(result.current.data).toBeUndefined();
  expect(rpc.mock.calls).toEqual([
    ["tnc_jobs_workspace", { p_company_id: id, p_month: null, p_action: null }],
  ]);
});
