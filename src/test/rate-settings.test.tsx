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

const calendar = {
  year: 2027,
  paid: [52, 52, 52, 52, 53, 52, 52],
  national: [50, 52, 52, 51, 51, 50, 50],
  sites: [
    {
      id: "thale",
      name: "Praxis",
      city: "Thale",
      region: "ST",
      days: [50, 52, 51, 51, 51, 50, 50],
    },
  ],
};
function renderSettings(admin: "owner" | "deputy" | null = null) {
  const state = resolveInitialCompanySetup({ id: "c", name: "Test" }, null, [], []);
  state.industry = "Restaurant / Gastronomie";
  state.setupCompleted = true;
  const data = { companyId: "c", config: null, configVersion: 4, calendar };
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
  useJobs.mockReturnValue({
    data: { companyId: "c", config, configVersion: 4, rate: 34.09, calendar },
    save,
  });
  click("Personalkosten");
  expect(screen.getByText("Aus dem Bruttolohn berechnet")).toBeVisible();
  expect(screen.getByText("34,09 €")).toBeVisible();
  expect(screen.getByText(/25 % Arbeitgeberzuschlag/)).toBeVisible();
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
  click("Planwerte anpassen");
  fireEvent.click(screen.getByLabelText("Bekannten Stundensatz verwenden"));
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

it("shows only monthly gross pay and weekly hours and calculates the editable plan immediately", async () => {
  renderSettings();
  click("Personalkosten");
  expect(screen.getAllByRole("textbox").filter((e) => e.closest(".rate-form"))).toHaveLength(2);
  expect(screen.queryByLabelText(/Feiertag|Krank/i)).toBeNull();
  enter(/Monatlicher Bruttolohn/, "3000");
  expect(screen.getByText("25,00 €")).toBeVisible();
  click("Planwerte anpassen");
  expect(screen.getByLabelText(/Arbeitgeberzuschlag/)).toHaveValue("25");
  expect(screen.queryByLabelText(/Feiertag|Krank/i)).toBeNull();
  enter(/Arbeitgeberzuschlag/, "30");
  expect(screen.getByText("26,00 €")).toBeVisible();
  click("Personalkosten");
  click("Alle Änderungen speichern");
  await waitFor(() => expect(saveMetrics).toHaveBeenCalledTimes(1));
  expect(save).toHaveBeenCalledWith({
    kind: "rate",
    version: 4,
    config: {
      mode: "gross",
      monthly: 3000,
      surcharge: 30,
      weekly: 40,
      weekMask: 31,
      vacation: 30,
    },
  });
  expect(JSON.stringify(saveMetrics.mock.calls)).not.toContain("3000");
});

it("keeps a failed draft, reveals it and blocks unrelated writes after a version conflict", async () => {
  renderSettings();
  click("Personalkosten");
  enter(/Monatlicher Bruttolohn/, "3000");
  click("Personalkosten");
  save.mockRejectedValueOnce(new Error("Stundensatz wurde bereits geändert."));
  click("Alle Änderungen speichern");
  await waitFor(() => expect(screen.getByLabelText(/Monatlicher Bruttolohn/)).toBeVisible());
  expect(screen.getByLabelText(/Monatlicher Bruttolohn/)).toHaveValue("3000");
  expect(saveMetrics).not.toHaveBeenCalled();
});
