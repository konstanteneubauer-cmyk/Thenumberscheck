import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { CompanyDashboard } from "@/components/company-dashboard";
import type { CompanySetupState } from "@/lib/company-setup";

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
  expect(screen.getByText("Verbrauchsprüfung noch nicht verfügbar.")).toBeVisible();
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
