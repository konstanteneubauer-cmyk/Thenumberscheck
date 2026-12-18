import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import type { ReactNode } from "react";
import { adminDestination, adminSearch, CompanyLink } from "@/components/admin-company-view";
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

it("opens the real leadership dashboard and keeps all seven links and drill-downs in one company", async () => {
  rpc.mockResolvedValue({ data: workspace, error: null });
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
