import { loadComparisonReadings } from "@/lib/site-comparison-data";
import { monthDay } from "@/lib/site-comparison";
import { savingsDay } from "@/lib/savings";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { loadTeamWorkspace } from "@/lib/team-access";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { CompanyDashboard } from "@/components/company-dashboard";
import type { CompanySetupState } from "@/lib/company-setup";

vi.mock("@/lib/site-comparison-data", () => ({ loadComparisonReadings: vi.fn().mockResolvedValue([]) }));
vi.mock("@/lib/team-access", () => ({ loadTeamWorkspace: vi.fn() }));

const state: CompanySetupState = {
  companyId: "test-company",
  companyName: "Athos",
  industry: "Restaurant / Gastronomie",
  plannedBranchCount: 1,
  useRegionalManagers: false,
  useBranchManagers: false,
  otherCapacityLabel: "",
  branches: [
    {
      id: "nord",
      name: "Nord",
      city: "Thale",
      area: "250",
      counts: { seats: "60" },
      persisted: true,
    },
  ],
  metrics: null,
  currentStep: 3,
  setupCompleted: true,
  hasSavedSetupRow: true,
};

afterEach(cleanup);

it("prioritises today's decisions and does not display placeholder figures", () => {
  render(<CompanyDashboard state={state} focusOnActions />);
  expect(screen.getAllByRole("heading", { level: 2 }).map((node) => node.textContent)).toEqual([
    "Heute wichtig",
    "Standortstatus",
  ]);
  expect(screen.getByText("Die Monatswerte finden Sie im Standortstatus.")).toBeVisible();
  expect(screen.queryByText("Auffällige Standorte")).not.toBeInTheDocument();
  expect(screen.queryByText("Fehlende Meldungen")).not.toBeInTheDocument();
  expect(screen.queryByText("Offen", { exact: true })).not.toBeInTheDocument();
  expect(screen.getByText("1 Standort")).toBeVisible();
});

it("offers an actual action only for persisted sites lacking an area", () => {
  const onEdit = vi.fn();
  const nord = state.branches[0]!;
  render(
    <CompanyDashboard
      state={{
        ...state,
        branches: [
          { ...nord, area: "" },
          { ...nord, id: "draft", name: "Entwurf", area: "", persisted: false },
        ],
      }}
      onEdit={onEdit}
      focusOnActions
    />,
  );
  const today = screen.getByRole("region", { name: "Heute wichtig" });
  expect(
    within(today).getByText("Für Nord fehlt die Fläche für den Verbrauchsvergleich."),
  ).toBeVisible();
  fireEvent.click(within(today).getByRole("button", { name: "Fläche ergänzen" }));
  expect(onEdit).toHaveBeenCalledWith(2);
});

it("leaves the shared admin presentation unchanged unless opted in", () => {
  render(<CompanyDashboard state={state} />);
  expect(screen.getByText("Auffällige Standorte")).toBeVisible();
  expect(screen.getByText("Fehlende Meldungen")).toBeVisible();
});

it("shows only assigned active readers when a location is opened", async () => {
  const reader = { user_id: "one", branch_id: "nord", branch_name: "Nord", alias: "Lena.Zeller.Athos.Thale",
    active: true, must_change_password: false, created_at: null, revoked_at: null };
  vi.mocked(loadTeamWorkspace).mockResolvedValue({
    company: { id: state.companyId, name: "Athos" }, branches: [], readers: [
      reader, { ...reader, user_id: "two", alias: "Dirk.Otto.Athos.Thale" },
      { ...reader, user_id: "three", branch_id: "west", alias: "Andy.West" },
      { ...reader, user_id: "four", active: false, alias: "Eva.Nord" },
    ],
  });
  const client = new QueryClient();
  render(<QueryClientProvider client={client}><CompanyDashboard state={state} focusOnActions /></QueryClientProvider>);
  fireEvent.click(screen.getByRole("button", { name: "Details" }));
  expect(await screen.findByText("Dirk Otto, Lena Zeller")).toBeVisible();
  expect(screen.queryByText(/Standortdaten bearbeiten|Standorte bearbeiten|Zentral für Athos gespeichert/)).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Schließen" }));
  expect(screen.queryByText("Dirk Otto, Lena Zeller")).not.toBeInTheDocument();
});

it("shows measured consumption for the last complete calendar month", async () => {
  const month = savingsDay(new Date()).slice(0,7);
  const from = monthDay(month,-1,1);
  const to = monthDay(month,0,1);
  vi.mocked(loadComparisonReadings).mockImplementation(async (_company,_month,meter) => meter === "strom" ? [
    {id:"1", branch_id:"nord", unit:"kWh", value:300, recorded_at:from+"T10:00:00Z"},
    {id:"2", branch_id:"nord", unit:"kWh", value:375, recorded_at:to+"T10:00:00Z"},
  ] : []);
  render(<CompanyDashboard state={state} focusOnActions />);
  expect(await screen.findByText("Strom: 75 kWh")).toBeVisible();
  expect(screen.getByText("2 erfasst")).toBeVisible();
  expect(screen.getByText("Wasser: Ablesungen fehlen")).toBeVisible();
});
