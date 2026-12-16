import { UnconfirmedChange } from "@/lib/company-readings";
import { Toaster } from "@/components/ui/sonner";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { ComponentType, ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { loadReadingSites, loadSiteReadings, manageReading, readingPhoto, saveReaderReading } =
  vi.hoisted(() => ({
    loadReadingSites: vi.fn(),
    loadSiteReadings: vi.fn(),
    manageReading: vi.fn(),
    readingPhoto: vi.fn(),
    saveReaderReading: vi.fn(),
  }));
vi.mock("@/lib/live-reading", () => ({ latestReceived: async () => null }));
vi.mock("@/lib/company-readings", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/company-readings")>()),
  loadReadingSites,
  loadSiteReadings,
  manageReading,
  readingPhoto,
}));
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
function renderPage(client = new QueryClient({ defaultOptions: { queries: { retry: false } } })) {
  const Page = Route.options.component!;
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
  it("holt den Entwurf nach einem Ladefehler nur am ursprünglichen Standort zurück", async () => {
    loadReadingSites.mockResolvedValue({ branches, materials: [] });
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    renderPage(client);
    fireEvent.click(await screen.findByRole("button", { name: "Neue Erfassung" }));
    fireEvent.change(screen.getByLabelText(/Zählerstand/), { target: { value: "543" } });
    fireEvent.change(screen.getByLabelText(/Notiz/), { target: { value: "Strom Nord" } });
    loadReadingSites.mockRejectedValueOnce(new Error("Verbindung unterbrochen"));
    await act(async () => {
      await client.invalidateQueries({ queryKey: ["reading-sites"] });
    });
    const retry = await screen.findByRole("button", { name: "Erneut versuchen" });
    expect(screen.queryByLabelText(/Zählerstand/)).toBeNull();
    fireEvent.click(retry);
    expect(await screen.findByLabelText(/Zählerstand/)).toHaveValue("543");
    expect(screen.getByLabelText(/Notiz/)).toHaveValue("Strom Nord");
    HTMLElement.prototype.scrollIntoView ??= () => {};
    fireEvent.keyDown(screen.getByLabelText("Standort"), { key: "Enter" });
    fireEvent.click(await screen.findByRole("option", { name: "West" }));
    expect(screen.getByLabelText(/Zählerstand/)).toHaveValue("");
    expect(screen.getByLabelText(/Notiz/)).toHaveValue("");
    expect(saveReaderReading).not.toHaveBeenCalled();
  });

  it("sperrt den Standort während des Speicherns und erhält den Entwurf bei Fehlern", async () => {
    loadReadingSites.mockResolvedValue({ branches, materials: [] });
    let rejectSave!: (error: Error) => void;
    saveReaderReading.mockReturnValueOnce(
      new Promise<void>((_, reject) => {
        rejectSave = reject;
      }),
    );
    renderPage();
    fireEvent.click(await screen.findByRole("button", { name: "Neue Erfassung" }));
    fireEvent.change(screen.getByLabelText(/Zählerstand/), { target: { value: "456" } });
    fireEvent.change(screen.getByLabelText(/Notiz/), { target: { value: "Strom" } });
    const save = screen.getByRole("button", { name: "Ablesung speichern" });
    await waitFor(() => expect(save).toBeEnabled());
    fireEvent.click(save);
    expect(screen.getByLabelText("Standort")).toBeDisabled();
    expect(screen.getByRole("button", { name: "Verlauf" })).toBeDisabled();
    rejectSave(new Error("Speichern fehlgeschlagen"));
    expect(await screen.findByRole("alert")).toHaveTextContent("Speichern fehlgeschlagen");
    expect(screen.getByLabelText("Standort")).toBeEnabled();
    expect(screen.getByLabelText(/Zählerstand/)).toHaveValue("456");
    expect(screen.getByLabelText(/Notiz/)).toHaveValue("Strom");
    expect(save).toBeEnabled();
  });

  it("verwirft den Entwurf eines nicht mehr verfügbaren Standorts", async () => {
    loadReadingSites.mockResolvedValue({ branches, materials: [] });
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    renderPage(client);
    fireEvent.click(await screen.findByRole("button", { name: "Neue Erfassung" }));
    fireEvent.change(screen.getByLabelText(/Zählerstand/), { target: { value: "500" } });
    loadReadingSites.mockResolvedValueOnce({ branches: [branches[1]], materials: [] });
    await act(async () => {
      await client.invalidateQueries({ queryKey: ["reading-sites"] });
    });
    expect(await screen.findByText("West")).toBeVisible();
    expect(screen.getByLabelText(/Zählerstand/)).toHaveValue("");
    await act(async () => {
      await client.invalidateQueries({ queryKey: ["reading-sites"] });
    });
    expect(await screen.findByLabelText("Standort")).toHaveTextContent("West");
    expect(screen.getByLabelText(/Zählerstand/)).toHaveValue("");
  });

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
    expect(screen.queryByRole("button", { name: "Bearbeiten" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Ablesung löschen" })).toBeNull();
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
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Ablesung speichern" })).toBeEnabled(),
    );
    fireEvent.click(screen.getByRole("button", { name: "Ablesung speichern" }));
    await waitFor(() => expect(screen.getByText("Gespeichert")).toBeVisible());
    expect(screen.getByRole("button", { name: "Neue Erfassung" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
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
        recorded_at: "2026-12-11T12:00:00Z",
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

  function renderMonthHistory() {
    loadReadingSites.mockResolvedValue({ branches, materials: [] });
    const row = {
      id: "test",
      reading_type: "strom",
      unit: "kWh",
      value: 100,
      recorded_at: "2026-12-01T10:00:00Z",
      note: null,
      photo_path: "test.jpg",
      material_id: null,
    };
    loadSiteReadings.mockResolvedValue({
      readings: [row, { ...row, id: "old", recorded_at: "2025-11-11T12:00:00Z" }],
      next: null,
    });
    readingPhoto.mockResolvedValue("https://example.test/test.jpg");
    renderPage();
    return row;
  }

  it("zeigt nach Jahres- und Monatsfilter in einem abgeschlossenen Monat nur das Foto", async () => {
    renderMonthHistory();
    fireEvent.keyDown(await screen.findByRole("combobox", { name: "Monat" }), { key: "Enter" });
    fireEvent.click(await screen.findByRole("option", { name: "November" }));
    fireEvent.keyDown(screen.getByRole("combobox", { name: "Jahr" }), { key: "Enter" });
    fireEvent.click(await screen.findByRole("option", { name: "2025" }));
    expect(screen.getByRole("combobox", { name: "Monat" })).toHaveTextContent("November");
    fireEvent.click(screen.getByRole("button", { name: "Foto ansehen" }));
    expect(await screen.findByRole("img", { name: "Foto der Ablesung" })).toHaveAttribute(
      "src",
      "https://example.test/test.jpg",
    );
    fireEvent.click(screen.getByRole("button", { name: "Schließen" }));
    expect(screen.queryByRole("button", { name: "Bearbeiten" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Ablesung löschen" })).toBeNull();
  });

  it("erlaubt Korrektur und Löschbestätigung nur im laufenden Monat", async () => {
    const row = renderMonthHistory();
    fireEvent.keyDown(await screen.findByRole("combobox", { name: "Jahr" }), { key: "Enter" });
    fireEvent.click(await screen.findByRole("option", { name: "2026" }));
    fireEvent.keyDown(screen.getByRole("combobox", { name: "Monat" }), { key: "Enter" });
    fireEvent.click(await screen.findByRole("option", { name: "Dezember" }));
    fireEvent.click(screen.getByRole("button", { name: "Bearbeiten" }));
    const date = screen.getByLabelText("Abgelesen am");
    expect(date).toHaveAttribute("min", "2026-12-01T00:00");
    fireEvent.change(date, { target: { value: "2026-11-30T23:59" } });
    expect(screen.getByRole("alert")).toHaveTextContent("Monat abgeschlossen");
    expect(screen.getByRole("button", { name: "Speichern" })).toBeDisabled();
    fireEvent.change(date, { target: { value: "2026-12-01T11:00" } });
    fireEvent.change(screen.getByLabelText("Wert (kWh)"), { target: { value: "90" } });
    // The previous reading is in a closed month outside the active filter.
    expect(screen.getByRole("button", { name: "Speichern" })).toBeDisabled();
    fireEvent.click(screen.getByRole("checkbox", { name: /Zählerwechsel/ }));
    fireEvent.click(screen.getByRole("button", { name: "Speichern" }));
    await waitFor(() =>
      expect(manageReading).toHaveBeenCalledWith(
        "nord",
        row,
        expect.objectContaining({
          value: 90,
          neighbors: {
            previous: expect.objectContaining({ id: "old", value: 100 }),
            next: null,
            confirmReset: true,
          },
        }),
      ),
    );
    await waitFor(() => expect(screen.getByText("Gespeichert")).toBeVisible());
    expect(screen.getByRole("combobox", { name: "Monat" })).toHaveTextContent("Dezember");
    fireEvent.click(await screen.findByRole("button", { name: "Ablesung löschen" }));
    expect(manageReading).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole("button", { name: "Endgültig löschen" }));
    await waitFor(() => expect(manageReading).toHaveBeenCalledWith("nord", row, null));
  });
});

it("kennzeichnet gleichzeitige widersprüchliche Zählungen nur beim betroffenen Artikel", async () => {
  loadReadingSites.mockResolvedValue({ branches, materials: [] });
  const count = {
    reading_type: "betriebsmittel",
    unit: "Flaschen",
    material_id: "soap",
    material_name: "Seife",
    recorded_at: "2026-12-14T05:00:00Z",
    note: null,
    photo_path: null,
  };
  loadSiteReadings.mockResolvedValue({
    readings: [
      { ...count, id: "a", value: 0 },
      { ...count, id: "b", value: 5, recorded_at: "2026-12-14T06:00:00+01:00" },
      { ...count, id: "c", value: 8, material_id: "oil", material_name: "Öl" },
    ],
    next: null,
  });
  renderPage();
  fireEvent.click(await screen.findByRole("button", { name: "Betriebsmittel" }));
  expect(await screen.findAllByText(/Widersprüchliche Zählungen/)).toHaveLength(2);
  expect(screen.getByText(/Öl · 8/).closest("article")).not.toHaveTextContent("prüfen");
});

it("verhindert halbe Flaschen bereits in der Erfassung und bei Korrekturen", async () => {
  const material = { id: "soap", name: "Seife", unit: "Flaschen" };
  const count = {
    id: "one",
    reading_type: "betriebsmittel",
    unit: material.unit,
    material_id: material.id,
    material_name: material.name,
    value: 6,
    recorded_at: "2026-12-14T05:00:00Z",
    note: null,
    photo_path: null,
  };
  loadReadingSites.mockResolvedValue({ branches, materials: [material] });
  loadSiteReadings.mockResolvedValue({ readings: [count], next: null });
  renderPage();
  fireEvent.click(await screen.findByRole("button", { name: "Betriebsmittel" }));
  fireEvent.click(await screen.findByRole("button", { name: "Bearbeiten" }));
  const correction = screen.getByLabelText("Wert (Flaschen)");
  fireEvent.change(correction, { target: { value: "1,5" } });
  expect(correction).toHaveAccessibleDescription(/ganze Zahlen/);
  const save = screen.getByRole("button", { name: "Speichern" });
  expect(save).toBeDisabled();
  fireEvent.click(save);
  expect(manageReading).not.toHaveBeenCalled();
  fireEvent.change(correction, { target: { value: "3" } });
  expect(save).toBeEnabled();

  fireEvent.click(screen.getByRole("button", { name: "Neue Erfassung" }));
  fireEvent.click(screen.getByRole("button", { name: "Betriebsmittel" }));
  fireEvent.change(screen.getByLabelText(/Betriebsmittel/), { target: { value: material.id } });
  const amount = screen.getByLabelText(/Menge in Flaschen/);
  fireEvent.change(amount, { target: { value: "1,5" } });
  expect(amount).toHaveAccessibleDescription(/ganze Zahlen/);
  const submit = screen.getByRole("button", { name: "Ablesung speichern" });
  expect(submit).toBeDisabled();
  fireEvent.click(submit);
  expect(saveReaderReading).not.toHaveBeenCalled();
  fireEvent.change(amount, { target: { value: "1.675" } });
  await waitFor(() => expect(submit).toBeEnabled());
});

it("zeigt den vollständigen Stromstand beim Anzeigen und Bearbeiten", async () => {
  const reading = {
    id: "meter",
    reading_type: "strom",
    unit: "kWh",
    value: 1675.3337512,
    recorded_at: "2026-12-14T05:00:00Z",
    note: null,
    photo_path: null,
    material_id: null,
  };
  loadReadingSites.mockResolvedValue({ branches, materials: [] });
  loadSiteReadings.mockResolvedValue({ readings: [reading], next: null });
  renderPage();
  expect(await screen.findByText("1.675,3337512 kWh")).toBeVisible();
  fireEvent.click(screen.getByRole("button", { name: "Bearbeiten" }));
  expect(screen.getByLabelText("Wert (kWh)")).toHaveValue("1675,3337512");
});

it("restores unsaved corrections after a history or site refresh failed", async () => {
  loadReadingSites.mockResolvedValue({ branches, materials: [] });
  const row = {
    id: "x",
    reading_type: "strom",
    unit: "kWh",
    value: 20564,
    recorded_at: "2026-11-30T23:00:00Z",
    note: null,
    material_id: null,
    photo_path: null,
  };
  loadSiteReadings.mockResolvedValue({ readings: [row], next: null });
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  renderPage(client);
  fireEvent.click(await screen.findByRole("button", { name: "Bearbeiten" }));
  expect(screen.getByLabelText("Abgelesen am")).toHaveValue("2026-12-01T00:00");
  fireEvent.change(screen.getByLabelText("Wert (kWh)"), { target: { value: "20565,88" } });
  fireEvent.change(screen.getByLabelText("Notiz"), { target: { value: "Korrektur" } });
  for (const [queryKey, mock] of [
    ["site-readings", loadSiteReadings],
    ["reading-sites", loadReadingSites],
  ] as const) {
    mock.mockRejectedValueOnce(new Error("offline"));
    await act(async () => {
      await client.invalidateQueries({ queryKey: [queryKey] });
    });
    const retry = await screen.findByRole("button", { name: "Erneut versuchen" });
    expect(screen.queryByLabelText("Wert (kWh)")).toBeNull();
    fireEvent.click(retry);
    expect(await screen.findByLabelText("Wert (kWh)")).toHaveValue("20565,88");
    expect(screen.getByLabelText("Notiz")).toHaveValue("Korrektur");
  }
  expect(manageReading).not.toHaveBeenCalled();
});

it("sperrt die laufende Korrektur beim Ansichtswechsel und schließt sie nach Erfolg", async () => {
  loadReadingSites.mockResolvedValue({ branches, materials: [] });
  const row = {
    id: "x",
    reading_type: "strom",
    unit: "kWh",
    value: 20564,
    recorded_at: "2026-11-30T23:00:00Z",
    note: null,
    material_id: null,
    photo_path: null,
  };
  loadSiteReadings.mockResolvedValue({ readings: [row], next: null });
  let release!: () => void;
  manageReading.mockReturnValueOnce(
    new Promise<void>((resolve) => {
      release = resolve;
    }),
  );
  renderPage();
  fireEvent.click(await screen.findByRole("button", { name: "Bearbeiten" }));
  fireEvent.change(screen.getByLabelText("Wert (kWh)"), { target: { value: "20565,88" } });
  fireEvent.click(screen.getByRole("button", { name: "Speichern" }));
  fireEvent.click(screen.getByRole("button", { name: "Neue Erfassung" }));
  fireEvent.click(screen.getByRole("button", { name: "Verlauf" }));
  const save = await screen.findByRole("button", { name: "Speichern" });
  expect(save).toBeDisabled();
  fireEvent.click(save);
  loadSiteReadings.mockResolvedValue({ readings: [{ ...row, value: 20565.88 }], next: null });
  await act(async () => release());
  expect(await screen.findByText("20.565,88 kWh")).toBeInTheDocument();
  expect(screen.queryByLabelText("Wert (kWh)")).toBeNull();
  expect(manageReading).toHaveBeenCalledTimes(1);
});

it("prüft einen Rückgang auch beim Korrigieren und bindet die Bestätigung an den Wert", async () => {
  const meter = {
    reading_type: "strom",
    unit: "kWh",
    material_id: null,
    photo_path: null,
    note: null,
  };
  loadReadingSites.mockResolvedValue({ branches, materials: [] });
  loadSiteReadings.mockResolvedValue({
    readings: [
      { ...meter, id: "later", value: 1500, recorded_at: "2026-12-14T05:00:00Z" },
      { ...meter, id: "earlier", value: 1000, recorded_at: "2026-12-07T05:00:00Z" },
    ],
    next: null,
  });
  renderPage();
  fireEvent.click((await screen.findAllByRole("button", { name: "Bearbeiten" }))[0]!);
  const field = screen.getByLabelText("Wert (kWh)");
  const save = screen.getByRole("button", { name: "Speichern" });
  fireEvent.change(field, { target: { value: "150" } });
  expect(save).toBeDisabled();
  fireEvent.click(screen.getByRole("checkbox", { name: /Zählerwechsel/ }));
  expect(save).toBeEnabled();
  fireEvent.change(field, { target: { value: "155" } });
  expect(save).toBeDisabled();
  fireEvent.change(field, { target: { value: "1.555,33" } });
  expect(save).toBeEnabled();
  expect(screen.queryByRole("checkbox", { name: /Zählerwechsel/ })).toBeNull();
});

it("keeps a small measured consumption and an untouched timestamp precise in the history", async () => {
  const meter = {
    reading_type: "strom",
    unit: "kWh",
    material_id: null,
    photo_path: null,
    note: null,
  };
  const last = {
    ...meter,
    id: "last",
    value: 1675.3337512,
    recorded_at: "2026-12-14T05:00:02.123456+00:00",
  };
  loadReadingSites.mockResolvedValue({ branches, materials: [] });
  loadSiteReadings.mockResolvedValue({
    readings: [
      last,
      { ...meter, id: "first", value: 1675.3337511, recorded_at: "2026-12-07T05:00:00Z" },
    ],
    next: null,
  });
  renderPage();
  fireEvent.click((await screen.findAllByRole("button", { name: "Bearbeiten" }))[0]!);
  expect(screen.getByText(/seit der vorherigen Ablesung/)).toHaveTextContent(
    "0,0000001 kWh seit der vorherigen Ablesung",
  );
  fireEvent.change(screen.getByLabelText("Notiz"), { target: { value: "Erdgeschoss" } });
  fireEvent.click(screen.getByRole("button", { name: "Speichern" }));
  await waitFor(() =>
    expect(manageReading).toHaveBeenCalledWith(
      "nord",
      last,
      expect.objectContaining({ recordedAt: last.recorded_at, value: last.value }),
    ),
  );
});

it.each(["Bearbeiten", "Ablesung löschen"])(
  "entfernt die offene Aktion %s am Monatswechsel",
  async (action) => {
    const meter = {
      id: "eins",
      reading_type: "wasser",
      unit: "m³",
      value: 111,
      recorded_at: "2026-12-14T06:00:00Z",
      material_id: null,
      photo_path: null,
      note: null,
    };
    loadReadingSites.mockResolvedValue({ branches, materials: [] });
    loadSiteReadings.mockResolvedValue({ readings: [meter], next: null });
    renderPage();
    fireEvent.click(await screen.findByRole("button", { name: "Wasser" }));
    fireEvent.click(await screen.findByRole("button", { name: action }));
    const confirm = action === "Bearbeiten" ? "Speichern" : "Endgültig löschen";
    expect(await screen.findByRole("button", { name: confirm })).toBeEnabled();
    vi.setSystemTime(new Date("2026-12-31T23:00:00Z"));
    fireEvent(document, new Event("visibilitychange"));
    expect(screen.queryByRole("button", { name: confirm })).toBeNull();
    expect(screen.queryByRole("button", { name: "Bearbeiten" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Ablesung löschen" })).toBeNull();
    expect(screen.getByText("111 m³")).toBeVisible();
    expect(manageReading).not.toHaveBeenCalled();
  },
);

describe("gleichzeitige Aktualisierungen im Verlauf", () => {
  const meter = {
    id: "latest",
    reading_type: "strom",
    unit: "kWh",
    material_id: null,
    photo_path: null,
    note: null,
    recorded_at: "2026-12-14T05:00:00Z",
    value: 120,
  };

  function withHistory(...readings: (typeof meter)[]) {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    loadReadingSites.mockResolvedValue({ branches, materials: [] });
    loadSiteReadings.mockResolvedValue({ readings, next: null });
    renderPage(client);
    return client;
  }

  async function refresh(client: QueryClient, ...readings: (typeof meter)[]) {
    loadSiteReadings.mockResolvedValue({ readings, next: null });
    await act(async () => {
      await client.invalidateQueries({ queryKey: ["site-readings"] });
    });
  }

  it.each(["gelöscht", "geändert"])(
    "behält die Korrektur lesbar, wenn der Eintrag anderswo %s wurde",
    async (action) => {
      const client = withHistory(meter);
      fireEvent.click(await screen.findByRole("button", { name: "Bearbeiten" }));
      fireEvent.change(screen.getByLabelText("Wert (kWh)"), { target: { value: "447,82" } });
      fireEvent.change(screen.getByLabelText("Notiz"), { target: { value: "Wert laut Foto" } });
      if (action === "gelöscht") await refresh(client);
      else await refresh(client, { ...meter, value: 121 });
      expect(await screen.findByRole("alert")).toHaveTextContent(/Entwurf.*kopieren/);
      expect(screen.getByDisplayValue("447,82")).toHaveAttribute("readonly");
      expect(screen.getByDisplayValue("Wert laut Foto")).toHaveAttribute("readonly");
      expect(screen.queryByRole("button", { name: "Speichern" })).toBeNull();
      fireEvent.click(screen.getByRole("button", { name: "Wasser" }));
      expect(screen.queryByDisplayValue("447,82")).toBeNull();
      fireEvent.click(screen.getByRole("button", { name: "Strom" }));
      fireEvent.click(await screen.findByRole("button", { name: "Entwurf verwerfen" }));
      expect(screen.queryByDisplayValue("447,82")).toBeNull();
      expect(screen.queryByRole("alert")).toBeNull();
      expect(manageReading).not.toHaveBeenCalled();
    },
  );

  it("prüft eine unbestätigte Löschung auch nach dem Verschwinden der Ablesung genau einmal", async () => {
    const verify = vi.fn().mockResolvedValue(undefined);
    manageReading.mockRejectedValueOnce(new UnconfirmedChange(verify));
    const client = withHistory(meter);
    fireEvent.click(await screen.findByRole("button", { name: "Ablesung löschen" }));
    fireEvent.click(screen.getByRole("button", { name: "Endgültig löschen" }));
    await screen.findByRole("button", { name: "Änderung prüfen" });
    await refresh(client);
    await screen.findByText(/nicht mehr vorhanden/);
    expect(screen.queryByRole("button", { name: "Endgültig löschen" })).toBeNull();
    expect(verify).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Änderung prüfen" }));
    await waitFor(() =>
      expect(screen.queryByRole("button", { name: "Änderung prüfen" })).toBeNull(),
    );
    expect(verify).toHaveBeenCalledTimes(1);
    expect(manageReading).toHaveBeenCalledTimes(1);
  });

  it("lädt bei Korrektur über die 500er-Grenze die vollständige Reihe erneut", async () => {
    const older = Array.from({ length: 499 }, (_, i) => ({
      ...meter,
      id: String(i),
      recorded_at: new Date(Date.parse("2026-12-13T23:00:00Z") - i * 60000).toISOString(),
      value: 800 - i,
    }));
    const first = { ...meter, value: 900 };
    const moved = { ...meter, value: 250, recorded_at: "2026-12-10T12:15:00Z" };
    loadSiteReadings
      .mockResolvedValueOnce({ readings: [first, ...older], next: older.at(-1) })
      .mockResolvedValueOnce({ readings: [moved], next: null });
    const client = withHistory(...older, moved);
    await screen.findByText("800 kWh");
    expect(screen.queryByText("100 kWh seit der vorherigen Ablesung")).toBeNull();
    const cache = client.getQueryData<(typeof meter)[]>([
      "site-readings",
      "leitung",
      "unternehmen",
      "nord",
      "strom",
    ]);
    expect(cache?.filter((row) => row.id === meter.id)).toEqual([moved]);
    expect(loadSiteReadings).toHaveBeenCalledTimes(3);
  });

  it("unterscheidet die doppelte Berliner Stunde bis zur Löschbestätigung", async () => {
    vi.setSystemTime(new Date("2026-10-25T02:00:00Z"));
    const winter = { ...meter, recorded_at: "2026-10-25T01:30:00Z" };
    withHistory(winter, { ...meter, id: "summer", recorded_at: "2026-10-25T00:30:00Z" });
    expect(await screen.findByText("25.10.2026, 02:30 (Sommerzeit)")).toBeVisible();
    const timestamp = screen.getByText("25.10.2026, 02:30 (Winterzeit)");
    fireEvent.click(screen.getAllByRole("button", { name: "Ablesung löschen" })[0]!);
    expect(timestamp.closest("article")).toHaveTextContent("Diese Ablesung wirklich löschen?");
    fireEvent.click(screen.getByRole("button", { name: "Endgültig löschen" }));
    expect(manageReading).toHaveBeenCalledWith("nord", winter, null);
  });

  it("erhält die Differenz zwischen getrennten Messungen derselben Millisekunde", async () => {
    withHistory(
      { ...meter, recorded_at: "2026-12-14T05:00:00.123451Z" },
      { ...meter, id: "older", recorded_at: "2026-12-14T06:00:00.12345+01:00", value: 100 },
    );
    expect(await screen.findByText("20 kWh seit der vorherigen Ablesung")).toBeVisible();
    expect(screen.queryByText(/Widersprüchliche Zählerstände/)).toBeNull();
  });
});
