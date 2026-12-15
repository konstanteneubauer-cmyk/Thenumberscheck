import { Toaster } from "@/components/ui/sonner";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { ComponentType, ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { loadReadingSites, loadSiteReadings, manageReading, readingPhoto, saveReaderReading } = vi.hoisted(() => ({
  loadReadingSites: vi.fn(),
  loadSiteReadings: vi.fn(),
  manageReading: vi.fn(),
  readingPhoto: vi.fn(),
  saveReaderReading: vi.fn(),
}));
vi.mock("@/lib/live-reading", () => ({ latestReceived: async () => null }));
vi.mock("@/lib/company-readings", () => ({ loadReadingSites, loadSiteReadings, manageReading, readingPhoto }));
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
      <Toaster />
      <Page />
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  vi.setSystemTime(new Date("2026-12-15T12:00:00Z"));
  vi.clearAllMocks();
  loadSiteReadings.mockResolvedValue({ readings: [], next: null });
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe("Ablesungen der Unternehmensleitung", () => {
  it("verwendet den älteren Anfangsstand ausschließlich für die erste Differenz", async () => {
    loadReadingSites.mockResolvedValue({ branches, materials: [] });
    const meter = { reading_type: "strom", unit: "kWh", material_id: null, photo_path: null };
    loadSiteReadings.mockResolvedValue({
      readings: [
        { ...meter, id: "in", value: 132, recorded_at: "2025-10-31T23:00:00Z", note: null },
        { ...meter, id: "out", value: 101, recorded_at: "2025-10-31T22:59:59Z", note: "Alt" },
      ],
      next: null,
    });
    renderPage();
    expect(await screen.findByText("31 kWh seit der vorherigen Ablesung")).toBeVisible();
    expect(screen.getByText("November 2025")).toBeVisible();
    expect(screen.queryByText("Alt")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Bearbeiten" }));
    fireEvent.change(screen.getByLabelText("Abgelesen am"), {
      target: { value: "2025-10-29T12:00" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Speichern" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("14 Kalendermonate");
    expect(manageReading).not.toHaveBeenCalled();
  });

  it("verwirft eine abgelaufene Monatsauswahl beim Jahreswechsel", async () => {
    loadReadingSites.mockResolvedValue({ branches, materials: [] });
    const meter = { reading_type: "strom", unit: "kWh", material_id: null, photo_path: null };
    loadSiteReadings.mockResolvedValue({
      readings: [
        { ...meter, id: "in", value: 132, recorded_at: "2026-12-01T10:00:00Z", note: null },
        { ...meter, id: "out", value: 101, recorded_at: "2025-11-01T10:00:00Z", note: null },
      ],
      next: null,
    });
    renderPage();
    HTMLElement.prototype.scrollIntoView ??= () => {};
    fireEvent.keyDown(await screen.findByRole("combobox", { name: "Jahr" }), { key: "Enter" });
    fireEvent.click(await screen.findByRole("option", { name: "2025" }));
    fireEvent.keyDown(screen.getByRole("combobox", { name: "Monat" }), { key: "Enter" });
    fireEvent.click(await screen.findByRole("option", { name: "November" }));
    expect(screen.getByText("November 2025")).toBeVisible();
    expect(screen.queryByText("Dezember 2026")).toBeNull();
    vi.setSystemTime(new Date("2026-12-31T23:00:00Z"));
    fireEvent(document, new Event("visibilitychange"));
    expect(await screen.findByText("Dezember 2026")).toBeVisible();
    expect(screen.queryByText("November 2025")).toBeNull();
    expect(screen.getByRole("combobox", { name: "Jahr" })).toHaveTextContent("Alle Jahre");
    expect(screen.getByRole("combobox", { name: "Monat" })).toHaveTextContent("Alle Monate");
  });

  it("öffnet den Verlauf des ersten Standorts und erfasst am ausgewählten Standort", async () => {
    loadReadingSites.mockResolvedValue({ branches, materials: [] });
    renderPage();
    const select = await screen.findByLabelText("Standort");
    expect(screen.queryByLabelText(/Zählerstand/)).toBeNull();
    await waitFor(() => expect(loadSiteReadings).toHaveBeenCalledWith("nord", null, "strom"));
    fireEvent.click(screen.getByRole("button", { name: "Wasser" }));
    await waitFor(() => expect(loadSiteReadings).toHaveBeenCalledWith("nord", null, "wasser"));
    HTMLElement.prototype.scrollIntoView ??= () => {};
    fireEvent.keyDown(select, { key: "Enter" });
    fireEvent.click(await screen.findByRole("option", { name: "West" }));
    fireEvent.click(screen.getByRole("button", { name: "Betriebsmittel" }));
    expect(screen.getByRole("heading", { name: /Erfassungsverlauf/ })).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Neue Erfassung" }));
    expect(screen.getByRole("heading", { name: "Neue Erfassung" })).toBeVisible();
    fireEvent.change(screen.getByLabelText(/Zählerstand/), { target: { value: "700" } });
    await waitFor(() => expect(screen.getByRole("button", { name: "Ablesung speichern" })).toBeEnabled());
    fireEvent.click(screen.getByRole("button", { name: "Ablesung speichern" }));
    await waitFor(() => expect(screen.getByText("Gespeichert")).toBeVisible());
    expect(screen.getByRole("button", { name: "Neue Erfassung" })).toHaveAttribute("aria-pressed", "true");
    expect(select).toHaveTextContent("West");
    expect(saveReaderReading).toHaveBeenCalledWith(
      expect.objectContaining({ branchId: "west", value: "700" }),
    );
    fireEvent.click(screen.getByRole("button", { name: "Verlauf" }));
    await waitFor(() => expect(loadSiteReadings).toHaveBeenCalledWith("west", null, "strom"));
    fireEvent.keyDown(select, { key: "Enter" });
    fireEvent.click(await screen.findByRole("option", { name: "Nord" }));
    await waitFor(() => expect(loadSiteReadings).toHaveBeenCalledWith("nord", null, "strom"));
    expect(select).toHaveTextContent("Nord");
  });

  it("öffnet bei genau einem Standort direkt den Verlauf", async () => {
    loadReadingSites.mockResolvedValue({ branches: branches.slice(0, 1), materials: [] });
    renderPage();
    expect(await screen.findByRole("heading", { name: "Ableseverlauf · Nord" })).toBeTruthy();
    expect(screen.queryByLabelText("Standort")).toBeNull();
  });
  it("erklärt den Tausenderpunkt vor dem Speichern einer neuen Ablesung", async () => {
    loadReadingSites.mockResolvedValue({ branches, materials: [] });
    renderPage();
    fireEvent.click(await screen.findByRole("button", { name: "Neue Erfassung" }));
    const field = screen.getByLabelText(/Zählerstand/);
    fireEvent.change(field, { target: { value: "1.623" } });
    expect(field).toHaveAccessibleDescription(/1623 kWh.*Komma/);
    fireEvent.change(field, { target: { value: "1.623,22" } });
    expect(screen.queryByText(/Der Punkt trennt Tausender/)).toBeNull();
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Ablesung speichern" })).toBeEnabled(),
    );
  });

  it.each([
    [1.623, "1,623", "1.623", 1623],
    ["1.623", "1,623", "1.623,22", 1623.22],
    [0.125, "0,125", "0,125", 0.125],
    [1.623, "1,623", "1,623", 1.623],
  ] as const)(
    "öffnet %s als %s und speichert %s als %s",
    async (value, initial, edit, expected) => {
      loadReadingSites.mockResolvedValue({ branches, materials: [] });
      const row = {
        id: "reading",
        reading_type: "strom",
        unit: "kWh",
        value,
        recorded_at: "2025-11-11T12:00:00Z",
        note: null,
        photo_path: null,
        material_id: null,
      };
      loadSiteReadings.mockResolvedValue({ readings: [row], next: null });
      renderPage();
      fireEvent.click(await screen.findByRole("button", { name: "Bearbeiten" }));
      const field = screen.getByLabelText("Wert (kWh)");
      expect(field).toHaveValue(initial);
      if (edit !== initial) fireEvent.change(field, { target: { value: edit } });
      if (edit === "1.623") expect(field).toHaveAccessibleDescription(/1623 kWh.*Komma/);
      fireEvent.click(screen.getByRole("button", { name: "Speichern" }));
      await waitFor(() =>
        expect(manageReading).toHaveBeenCalledWith(
          "nord",
          row,
          expect.objectContaining({ value: expected }),
        ),
      );
    },
  );

  it("filtert nach Jahr und Monat und öffnet Foto, Korrektur und Löschbestätigung", async () => {
    loadReadingSites.mockResolvedValue({ branches, materials: [] });
    const row = { id: "test", reading_type: "strom", unit: "kWh", value: 100,
      recorded_at: "2025-11-11T12:00:00Z", note: null, photo_path: "test.jpg", material_id: null };
    loadSiteReadings.mockResolvedValue({ readings: [
      { ...row, id: "new", recorded_at: "2026-12-01T10:00:00Z" }, row], next: null });
    readingPhoto.mockResolvedValue("https://example.test/test.jpg");
    renderPage();
    fireEvent.keyDown(await screen.findByRole("combobox", { name: "Monat" }), { key: "Enter" });
    fireEvent.click(await screen.findByRole("option", { name: "November" }));
    fireEvent.keyDown(screen.getByRole("combobox", { name: "Jahr" }), { key: "Enter" });
    fireEvent.click(await screen.findByRole("option", { name: "2025" }));
    expect(screen.getByRole("combobox", { name: "Monat" })).toHaveTextContent("November");
    fireEvent.click(screen.getByRole("button", { name: "Foto ansehen" }));
    expect(await screen.findByRole("img", { name: "Foto der Ablesung" })).toHaveAttribute("src", "https://example.test/test.jpg");
    fireEvent.click(screen.getByRole("button", { name: "Schließen" }));
    fireEvent.click(screen.getByRole("button", { name: "Bearbeiten" }));
    fireEvent.change(screen.getByLabelText("Wert (kWh)"), { target: { value: "112" } });
    fireEvent.click(screen.getByRole("button", { name: "Speichern" }));
    await waitFor(() => expect(manageReading).toHaveBeenCalledWith("nord", row, expect.objectContaining({ value: 112 })));
    await waitFor(() => expect(screen.getByText("Gespeichert")).toBeVisible());
    expect(screen.getByRole("combobox", { name: "Monat" })).toHaveTextContent("November");
    fireEvent.click(await screen.findByRole("button", { name: "Ablesung löschen" }));
    expect(manageReading).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole("button", { name: "Endgültig löschen" }));
    await waitFor(() => expect(manageReading).toHaveBeenCalledWith("nord", row, null));
  });

});
