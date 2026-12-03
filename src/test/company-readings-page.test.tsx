import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { ComponentType, ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { loadReadingSites, loadSiteReadings, saveReaderReading } = vi.hoisted(() => ({
  loadReadingSites: vi.fn(),
  loadSiteReadings: vi.fn(),
  saveReaderReading: vi.fn(),
}));
vi.mock("@/lib/live-reading", () => ({ latestReceived: async () => null }));
vi.mock("@/lib/company-readings", () => ({ loadReadingSites, loadSiteReadings }));
vi.mock("@/lib/reader-workspace", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/reader-workspace")>()),
  saveReaderReading,
}));
vi.mock("@/components/app-shell", () => ({
  AppShell: ({ children }: { children: ReactNode }) => children,
}));
vi.mock("@tanstack/react-router", () => ({
  createFileRoute: () => (options: { component: ComponentType }) => ({
    options,
    useRouteContext: () => ({
      access: { userId: "leitung", companyId: "unternehmen", companyName: "Testfirma" },
    }),
  }),
  Link: ({ children }: { children: ReactNode }) => children,
}));

import { Route } from "@/routes/ablesungen";

const branches = [
  { id: "nord", name: "Nord" },
  { id: "west", name: "West" },
];
function renderPage() {
  const Page = Route.options.component!;
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <Page />
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  loadSiteReadings.mockResolvedValue({ readings: [], next: null });
});
afterEach(cleanup);

describe("Ablesungen der Unternehmensleitung", () => {
  it("verlangt bei mehreren Standorten eine Auswahl und hält Speicherung und Verlauf am gewählten Standort", async () => {
    loadReadingSites.mockResolvedValue({ branches, materials: [] });
    renderPage();
    const select = await screen.findByLabelText("Standort");
    expect(screen.queryByLabelText(/Zählerstand/)).toBeNull();
    HTMLElement.prototype.scrollIntoView ??= () => {};
    fireEvent.keyDown(select, { key: "Enter" });
    fireEvent.click(await screen.findByRole("option", { name: "West" }));
    fireEvent.change(screen.getByLabelText(/Zählerstand/), { target: { value: "700" } });
    await waitFor(() => expect(screen.getByRole("button", { name: "Ablesung speichern" })).toBeEnabled());
    fireEvent.click(screen.getByRole("button", { name: "Ablesung speichern" }));
    expect(await screen.findByText("Ablesung für West gespeichert.")).toBeTruthy();
    expect(saveReaderReading).toHaveBeenCalledWith(
      expect.objectContaining({ branchId: "west", value: "700" }),
    );
    fireEvent.click(screen.getByRole("button", { name: "Verlauf" }));
    await waitFor(() => expect(loadSiteReadings).toHaveBeenCalledWith("west", null));
    fireEvent.keyDown(select, { key: "Enter" });
    fireEvent.click(await screen.findByRole("option", { name: "Nord" }));
    await waitFor(() => expect(loadSiteReadings).toHaveBeenCalledWith("nord", null));
    expect(screen.queryByText("Ablesung für West gespeichert.")).toBeNull();
  });

  it("öffnet bei genau einem Standort direkt das Formular", async () => {
    loadReadingSites.mockResolvedValue({ branches: branches.slice(0, 1), materials: [] });
    renderPage();
    expect(await screen.findByLabelText(/Zählerstand/)).toBeTruthy();
    expect(screen.queryByLabelText("Standort")).toBeNull();
  });
});
