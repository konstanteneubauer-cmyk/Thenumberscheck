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
  vi.unstubAllGlobals();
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
  const data = {
    companyId: "c",
    config: null,
    rate: null,
    configVersion: 4,
    calendar,
    employees: [],
    jobs: [],
  };
  useJobs.mockReturnValue({ data, save });
  save.mockImplementation(async (action: JobAction) => {
    if (action.kind !== "employee") throw new Error("Unerwartete Aktion");
    const updated = { ...data, employees: [action.employee] };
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

it("keeps confidential costs out of a deputy's view", () => {
  renderSettings("deputy");
  expect(screen.queryByRole("button", { name: "Mitarbeitende und Personalkosten" })).toBeNull();
  expect(useJobs).not.toHaveBeenCalled();
});
it("shows staff to the owner without editing controls", () => {
  renderSettings("owner");
  click("Mitarbeitende und Personalkosten");
  expect(screen.getByText("0 Mitarbeitende")).toBeVisible();
  expect(screen.queryByRole("button", { name: "Mitarbeitende hinzufügen" })).toBeNull();
});
it("saves salary only for the named person and lets setup continue after saving", async () => {
  renderSettings();
  click("Mitarbeitende und Personalkosten");
  click("Mitarbeitende hinzufügen");
  expect(screen.getByRole("button", { name: "Alle Änderungen speichern" })).toBeDisabled();
  enter(/^Name$/, "Anna");
  fireEvent.click(screen.getByLabelText("Aus Bruttolohn berechnen"));
  enter(/Monatlicher Bruttolohn/, "3000");
  expect(screen.getByText("25,00 €")).toBeVisible();
  expect(screen.queryByLabelText(/Feiertag|Krank|Geburtsdatum/i)).toBeNull();
  fireEvent.click(screen.getByText("Planwerte anpassen"));
  expect(screen.getByLabelText(/Arbeitgeberzuschlag/)).toHaveValue("25");
  enter(/Arbeitgeberzuschlag/, "30");
  expect(screen.getByText("26,00 €")).toBeVisible();
  click("Speichern");
  await waitFor(() =>
    expect(screen.getByRole("button", { name: "Alle Änderungen speichern" })).toBeEnabled(),
  );
  expect(save).toHaveBeenCalledWith({
    kind: "employee",
    employee: expect.objectContaining({
      name: "Anna",
      rate: 26,
      pay: { mode: "gross", monthly: 3000, weekly: 40, weekMask: 31, vacation: 30, surcharge: 30 },
    }),
  });
  click("Alle Änderungen speichern");
  await waitFor(() => expect(saveMetrics).toHaveBeenCalled());
  expect(JSON.stringify(saveMetrics.mock.calls)).not.toContain("3000");
});

it("explains the displayed hourly rate on hover and updates the calculation for the current inputs", async () => {
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  renderSettings();
  click("Mitarbeitende und Personalkosten");
  click("Mitarbeitende hinzufügen");
  fireEvent.click(screen.getByLabelText("Aus Bruttolohn berechnen"));
  const rateButton = () => screen.getByRole("button", { name: /je Einsatzstunde · Rechenweg/ });
  expect(screen.queryByRole("button", { name: /Rechenweg/ })).toBeNull();
  enter(/Monatlicher Bruttolohn/, "6000");
  fireEvent.pointerMove(rateButton(), { pointerType: "mouse" });
  const hint = await screen.findByRole("tooltip");
  expect(hint).toHaveTextContent("6.000,00 €");
  expect(hint).toHaveTextContent("+ 25 % Arbeitgeberzuschlag");
  expect(hint).toHaveTextContent("1.500,00 €");
  expect(hint).toHaveTextContent("12 Monate × 7.500,00 €");
  expect(hint).toHaveTextContent("225 Tage × 8 h pro Tag");
  expect(hint).toHaveTextContent("90.000,00 € ÷ 1.800 h");
  expect(hint).toHaveTextContent("50,00 € je Einsatzstunde");
  fireEvent.keyDown(document, { key: "Escape" });
  expect(screen.queryByRole("tooltip")).toBeNull();
  fireEvent.click(screen.getByText("Planwerte anpassen"));
  fireEvent.click(screen.getByLabelText("Bruttolohn pro Stunde"));
  enter(/Bruttolohn je Stunde/, "15");
  fireEvent.keyDown(rateButton(), { key: "Enter" });
  const updated = screen.getByRole("tooltip");
  expect(updated).toHaveTextContent("2.088 h");
  expect(updated).toHaveTextContent("39.150,00 € ÷ 1.800 h");
  expect(updated).toHaveTextContent("21,75 € je Einsatzstunde");
  enter(/Wochenstunden/, "");
  expect(screen.queryByRole("tooltip")).toBeNull();
  expect(screen.queryByRole("button", { name: /Rechenweg/ })).toBeNull();
  expect(save).not.toHaveBeenCalled();
});
