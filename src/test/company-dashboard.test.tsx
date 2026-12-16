import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { CompanyDashboard } from "@/components/company-dashboard";
import type { CompanySetupState } from "@/lib/company-setup";

vi.mock("@/lib/live-reading", () => ({ recentReceived: vi.fn().mockResolvedValue([]) }));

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

it("shows priorities without a second site list or monthly consumption on the home page", () => {
  render(
    <CompanyDashboard
      state={state}
      focusOnActions
      priorities={<h2>Nord · Prüfreihenfolge</h2>}
    />,
  );
  expect(screen.getByRole("heading", { name: "Nord · Prüfreihenfolge" })).toBeVisible();
  expect(screen.queryByText(/Standortstatus|Zuletzt eingegangen|Monatsverbrauch|Zählerstände/)).not.toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "Details" })).not.toBeInTheDocument();
  expect(screen.queryByText("Auffällige Standorte")).not.toBeInTheDocument();
  expect(screen.queryByText("Fehlende Meldungen")).not.toBeInTheDocument();
});

it("does not point to the removed status section when there are no priorities", () => {
  const { container } = render(<CompanyDashboard state={state} focusOnActions />);
  expect(container).toBeEmptyDOMElement();
});

it("keeps the first site setup action available", () => {
  const onEdit = vi.fn();
  render(<CompanyDashboard state={{ ...state, branches: [] }} focusOnActions onEdit={onEdit} />);
  fireEvent.click(screen.getByRole("button", { name: "Standorte erfassen" }));
  expect(onEdit).toHaveBeenCalledWith(2);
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

it("shows the recorded count in the admin view and marks unavailable assessments as unknown", () => {
  render(<CompanyDashboard state={state} readingTotal={125} />);
  expect(screen.getByText("125")).toBeVisible();
  expect(screen.getAllByText("–", { selector: "strong" })).toHaveLength(2);
  expect(screen.queryByText("Offen")).toBeNull();
  expect(screen.getByText("Auffällige Standorte")).toBeVisible();
  expect(screen.getByText("Fehlende Meldungen")).toBeVisible();
  expect(screen.getByText("Standortstatus")).toBeVisible();
  fireEvent.click(screen.getByRole("button", { name: "Details" }));
  expect(screen.getByText("250 m²")).toBeVisible();
});
