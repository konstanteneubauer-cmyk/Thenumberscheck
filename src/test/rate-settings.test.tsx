import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { type ReactNode } from "react";
import { afterEach, expect, it, vi } from "vitest";
import { CompanySetupWizard } from "@/components/company-setup-wizard";
import { AdminCompanyContext } from "@/components/admin-company-view";
import { resolveInitialCompanySetup } from "@/lib/company-setup";
import type { JobAction } from "@/lib/jobs";

const { useJobs, save, saveMetrics } = vi.hoisted(() => ({
  useJobs: vi.fn(),
  save: vi.fn(),
  saveMetrics: vi.fn(),
}));
vi.mock("@/hooks/use-jobs", () => ({ useJobs }));
vi.mock("@/lib/company-setup", async (original) => ({
  ...(await original<typeof import("@/lib/company-setup")>()),
  saveCompanyStep3Complete: saveMetrics,
}));
vi.mock("@/components/app-shell", () => ({
  AppShell: ({ children }: { children: ReactNode }) => children,
  SetupProgress: () => null,
}));
vi.mock("@tanstack/react-router", () => ({
  Link: ({ children }: { children: ReactNode }) => children,
}));
vi.mock("@/integrations/supabase/client", () => ({ supabase: {} }));

afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});

function renderSettings(admin: "owner" | "deputy" | null = null) {
  const state = resolveInitialCompanySetup({ id: "c", name: "Test" }, null, [], []);
  state.industry = "Restaurant / Gastronomie";
  state.setupCompleted = true;
  const data = { companyId: "c", config: null, configVersion: 4 };
  useJobs.mockReturnValue({ data, save });
  save.mockImplementation(async (action: JobAction) => {
    if (action.kind !== "rate") throw new Error("Unerwartete Aktion");
    const updated = { ...data, configVersion: 5, config: action.config };
    useJobs.mockReturnValue({ data: updated, save });
    return updated;
  });
  saveMetrics.mockResolvedValue(state);
  render(
    <AdminCompanyContext.Provider
      value={
        admin
          ? {
              userId: "a",
              companyId: "c",
              companyName: "Test",
              path: "/kennzahlen",
              ...(admin === "owner" && { canReadJobs: true }),
            }
          : null
      }
    >
      <QueryClientProvider client={new QueryClient()}>
        <CompanySetupWizard
          state={state}
          initialStep={3}
          onCompleted={vi.fn()}
          onStateChange={vi.fn()}
          onSignOut={vi.fn()}
        />
      </QueryClientProvider>
    </AdminCompanyContext.Provider>,
  );
}

function click(name: string) {
  fireEvent.click(screen.getByRole("button", { name }));
}

function enter(label: RegExp, value: string) {
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
}

it("keeps confidential rates out of admin views without an owner grant", () => {
  renderSettings("deputy");
  expect(screen.queryByRole("button", { name: "Personalkosten" })).toBeNull();
  expect(useJobs).not.toHaveBeenCalled();
});

it("points the owner to individual rates when no company default exists", () => {
  renderSettings("owner");
  expect(useJobs).not.toHaveBeenCalled();
  click("Personalkosten");
  expect(screen.getByText("Kein Unternehmensstandard hinterlegt.")).toBeVisible();
  expect(screen.getByText("Individuelle Stundensätze im Team ansehen")).toBeVisible();
  expect(screen.queryByRole("button", { name: "Personalkosten speichern" })).toBeNull();
  expect(screen.queryByLabelText(/Personalkosten je Einsatzstunde/)).toBeNull();
});

it("shows the rate and its calculation to the owner without any editor", () => {
  renderSettings("owner");
  const config = {
    mode: "gross",
    monthly: 3500,
    surcharge: 25,
    weekly: 40,
    daysPerWeek: 5,
    vacation: 30,
    holidays: 10,
    sick: 15,
    otherHours: 100,
  };
  useJobs.mockReturnValue({ data: { companyId: "c", config, configVersion: 4 }, save });
  click("Personalkosten");
  expect(screen.getByText("Aus dem Bruttogehalt berechnet")).toBeVisible();
  expect(screen.getByText("1.540 h")).toBeVisible();
  expect(screen.getByText("34,09 €")).toBeVisible();
  expect(screen.getByText("Arbeitgebernebenkosten (%)")).toBeVisible();
  expect(screen.queryByLabelText(/Monatliches Bruttogehalt/)).toBeNull();
  expect(screen.queryByRole("button", { name: "Personalkosten speichern" })).toBeNull();
  expect(screen.getByRole("button", { name: "Alle Änderungen speichern" })).toBeDisabled();
  click("Personalkosten");
  expect(screen.queryByText("34,09 €")).toBeNull();
  expect(save).not.toHaveBeenCalled();
});

it("loads on demand, validates a positive manual rate and saves independently of utility prices", async () => {
  renderSettings();
  expect(useJobs).not.toHaveBeenCalled();
  click("Personalkosten");
  expect(useJobs).toHaveBeenCalledWith("c");
  enter(/Personalkosten je Einsatzstunde/, "0");
  click("Personalkosten speichern");
  expect(save).not.toHaveBeenCalled();
  enter(/Personalkosten je Einsatzstunde/, "35,12");
  click("Personalkosten speichern");
  await waitFor(() =>
    expect(screen.getByRole("button", { name: "Personalkosten speichern" })).toBeDisabled(),
  );
  expect(save).toHaveBeenCalledWith({
    kind: "rate",
    version: 4,
    config: { mode: "manual", manual: 35.12 },
  });
  expect(saveMetrics).not.toHaveBeenCalled();
});

it("previews the gross and total methods, separates their monthly values and saves even when collapsed", async () => {
  renderSettings();
  click("Personalkosten");
  fireEvent.click(screen.getByLabelText("Aus Bruttogehalt berechnen"));
  enter(/Monatliches Bruttogehalt/, "3500");
  enter(/Arbeitgebernebenkosten/, "25");
  enter(/Wochenstunden/, "40");
  enter(/Urlaubstage pro Jahr/, "30");
  enter(/Feiertage an Arbeitstagen/, "10");
  enter(/Krankheitstage pro Jahr/, "15");
  enter(/Sonstige Ausfallstunden/, "100");
  expect(screen.getByText("1.540 h")).toBeVisible();
  expect(screen.getByText("34,09 €")).toBeVisible();
  fireEvent.click(screen.getByLabelText("Aus Arbeitgeberkosten berechnen"));
  expect(screen.getByLabelText(/Monatliche Arbeitgeberkosten/)).toHaveValue("");
  enter(/Monatliche Arbeitgeberkosten/, "4375");
  expect(screen.getByText("34,09 €")).toBeVisible();
  click("Personalkosten");
  click("Alle Änderungen speichern");
  await waitFor(() => expect(saveMetrics).toHaveBeenCalledTimes(1));
  expect(save).toHaveBeenCalledWith({
    kind: "rate",
    version: 4,
    config: {
      mode: "total",
      monthly: 4375,
      weekly: 40,
      daysPerWeek: 5,
      vacation: 30,
      holidays: 10,
      sick: 15,
      otherHours: 100,
    },
  });
  expect(JSON.stringify(saveMetrics.mock.calls)).not.toContain("4375");
});

it("keeps a failed draft, reveals it and blocks unrelated writes after a version conflict", async () => {
  renderSettings();
  click("Personalkosten");
  enter(/Personalkosten je Einsatzstunde/, "40");
  click("Personalkosten");
  save.mockRejectedValueOnce(new Error("Stundensatz wurde bereits geändert."));
  click("Alle Änderungen speichern");
  await waitFor(() =>
    expect(screen.getByLabelText(/Personalkosten je Einsatzstunde/)).toBeVisible(),
  );
  expect(screen.getByLabelText(/Personalkosten je Einsatzstunde/)).toHaveValue("40");
  expect(saveMetrics).not.toHaveBeenCalled();
});
