import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, within, fireEvent } from "@testing-library/react";
import type { ComponentType, ReactNode } from "react";
import { expect, it, vi } from "vitest";

vi.mock("@tanstack/react-router", () => ({
  Link: ({ children, search }: { children: ReactNode; search: { artikel: string } }) => (
    <a href={"/uebersichten?artikel=" + search.artikel}>{children}</a>
  ),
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
      { id: "ost", name: "Ost" },
    ],
    materials: [
      { id: "soap", name: "Seife", unit: "Flasche" },
      { id: "bags", name: "Müllbeutel", unit: "Paket" },
      { id: "paper", name: "Papier", unit: "Packung" },
    ],
  }),
  loadSiteReadings: async (site: string) => ({
    readings: [
      ...[
        ["bags", 9, "Paket"],
        ["paper", 10, "Packung"],
      ].map(([material_id, value, unit]) => ({
        material_id,
        value,
        unit,
        recorded_at: "2026-12-05T12:00:00Z",
      })),
      ...["2026-12-05", "2026-11-05"].map((day, i) => ({
        id: day,
        recorded_at: day + "T10:00:00Z",
        material_id: "soap",
        material_name: "Seife",
        value: i ? 7 : site === "nord" ? 4 : site === "ost" ? 2 : 0,
        unit: "Flasche",
      })),
    ],
    next: null,
  }),
}));
import { Route } from "@/routes/betriebsmittel";

it("bewertet die letzte Zählung je Standort und zeigt den Bedarf des gewählten Standorts", async () => {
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
  expect(screen.getByText("Was braucht dieser Standort?")).toBeTruthy();
  const low = screen.getByText("Was wird als Nächstes knapp?").parentElement!;
  expect(low).toHaveTextContent("Seife · 4 Flaschen");
  expect(low).toHaveTextContent("Müllbeutel · 9 Pakete");
  expect(low).not.toHaveTextContent("Papier");
  const ost = (await screen.findByRole("heading", { name: "Gesamtbestand Standort Ost" }))
    .parentElement!;
  expect(ost).toHaveTextContent("Seife · 2 Flaschen");
  expect(ost).toHaveTextContent("Müllbeutel · 9 Pakete");
  expect(screen.getAllByRole("heading", { level: 4 }).map((h) => h.textContent)).toEqual([
    "Gesamtbestand Standort Ost",
    "Gesamtbestand Standort West",
  ]);
  fireEvent.keyDown(screen.getByLabelText("Standort"), { key: "Enter" });
  fireEvent.click(await screen.findByRole("option", { name: "West" }));
  expect(await screen.findByText("0 Flaschen")).toBeTruthy();
  expect(screen.getByRole("table")).toHaveTextContent("0,00 €");
  expect(screen.getByText("Was wird als Nächstes knapp?").parentElement).not.toHaveTextContent(
    "Seife",
  );
  expect(
    (await screen.findByRole("heading", { name: "Gesamtbestand Standort Nord" })).parentElement,
  ).toHaveTextContent("Seife · 4 Flaschen");
  expect(screen.queryByRole("link")).toBeNull();
});
