import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, within, fireEvent } from "@testing-library/react";
import type { ComponentType, ReactNode } from "react";
import { expect, it, vi } from "vitest";

vi.mock("@tanstack/react-router", () => ({
  createFileRoute: () => (options: { component: ComponentType }) => ({
    options,
    useRouteContext: () => ({ access: { userId: "u", companyId: "c", companyName: "Demo" } }),
  }),
}));
vi.mock("@/components/app-shell", () => ({
  AppShell: ({ children }: { children: ReactNode }) => children,
}));
vi.mock("@/components/sign-out-button", () => ({ SignOutButton: () => null }));
vi.mock("@/lib/site-comparison-data", () => ({
  loadComparisonSettings: async () => ({
    metrics: [{ id: "soap", unit: "Flasche", tariff: { standard: "2", branches: { nord: "3" } } }],
  }),
}));
vi.mock("@/lib/company-readings", () => ({
  loadReadingSites: async () => ({
    branches: [
      { id: "nord", name: "Nord" },
      { id: "west", name: "West" },
    ],
    materials: [{ id: "soap", name: "Seife", unit: "Flasche" }],
  }),
  loadSiteReadings: async (site: string) => ({
    readings: ["2026-12-05", "2026-11-05"].map((day, i) => ({
      id: day,
      recorded_at: day + "T10:00:00Z",
      material_id: "soap",
      material_name: "Seife",
      value: i ? 7 : site === "nord" ? 4 : 0,
      unit: "Flasche",
    })),
    next: null,
  }),
}));
import { Route } from "@/routes/betriebsmittel";

it("bewertet die letzte Zählung je Standort unabhängig vom Verlaufsfilter", async () => {
  const Page = Route.options.component!;
  render(
    <QueryClientProvider client={new QueryClient()}>
      <Page />
    </QueryClientProvider>,
  );
  const table = await screen.findByRole("table");
  expect(within(table).getByText("4 Flaschen")).toBeTruthy();
  expect(table).toHaveTextContent("12,00 €");
  HTMLElement.prototype.scrollIntoView ??= () => {};
  fireEvent.keyDown(screen.getByLabelText("Monat"), { key: "Enter" });
  fireEvent.click(await screen.findByRole("option", { name: "November" }));
  expect(screen.getByText("Seife · 7 Flaschen")).toBeTruthy();
  expect(table).toHaveTextContent("12,00 €");
  fireEvent.keyDown(screen.getByLabelText("Standort"), { key: "Enter" });
  fireEvent.click(await screen.findByRole("option", { name: "West" }));
  expect(await screen.findByText("0 Flaschen")).toBeTruthy();
  expect(screen.getByRole("table")).toHaveTextContent("0,00 €");
});
