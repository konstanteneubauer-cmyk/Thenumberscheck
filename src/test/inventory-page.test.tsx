import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, within, fireEvent } from "@testing-library/react";
import type { ComponentType, ReactNode } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const conflictAt = vi.hoisted(() => vi.fn<(site: string) => boolean>());
const stockTime = vi.hoisted(() => vi.fn<(site: string) => string>());
const fractional = vi.hoisted(() => vi.fn<() => boolean>());
type Count = { material_id: string; unit: string; value: number; recorded_at: string };
const custom = vi.hoisted(() => vi.fn<() => { readings: Count[] } | undefined>());
const forecast = vi.hoisted(() => vi.fn<() => boolean>());
const changedUnit = vi.hoisted(() => vi.fn<() => boolean>());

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
    metrics: fractional()
      ? [{ id: "soap", unit: "Liter", tariff: { standard: "2,01", branches: {} } }]
      : [
          {
            id: "soap",
            unit: changedUnit() ? "Kisten" : "Flasche",
            tariff: { standard: "2", branches: { nord: "3" } },
            ...(changedUnit() && { pastPrices: { Flasche: { standard: "9", branches: {} } } }),
          },
        ],
    currentMonth: "2026-12",
    closedMonths: {
      "2026-11": {
        settings: {
          metrics: [
            { id: "soap", unit: "Flasche", tariff: { standard: "5", branches: { nord: "4" } } },
          ],
        },
        readings: [],
      },
    },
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
      { id: "soap", name: "Seife", unit: changedUnit() ? "Kisten" : "Flasche" },
      { id: "bags", name: "Müllbeutel", unit: "Paket" },
      { id: "paper", name: "Papier", unit: "Packung" },
    ],
  }),
  loadSiteReadings: async (site: string) => ({
    readings: forecast()
      ? [
          ["bags", "Paket", 80, 10],
          ["soap", "Flasche", 10, 9],
          ["paper", "Packung", 12, 4],
        ]
          .flatMap(([material_id, unit, start, end]) =>
            ["2026-12-08", "2026-12-15"].map((day, i) => ({
              material_id,
              unit,
              value: i ? end : start,
              recorded_at: (site === "nord" ? day : "2025-11-03") + "T06:00:00Z",
            })),
          )
          .filter((_, i) => site === "nord" || i % 2)
      : [
          ...(conflictAt(site)
            ? [
                {
                  id: "other",
                  recorded_at: "2026-12-05T11:00:00+01:00",
                  material_id: "soap",
                  material_name: "Seife",
                  value: 99,
                  unit: "Flasche",
                },
              ]
            : []),
          ...[
            ["bags", 9, "Paket"],
            ["paper", 10, "Packung"],
          ].map(([material_id, value, unit]) => ({
            material_id,
            value,
            unit,
            recorded_at: stockTime(site),
          })),
          ...["2026-12-05", "2026-11-05"].map((day, i) => ({
            id: day,
            recorded_at: day + "T10:00:00Z",
            material_id: "soap",
            material_name: "Seife",
            value: fractional() ? 0.5 : i ? 7 : site === "nord" ? 4 : site === "ost" ? 2 : 0,
            unit: fractional() ? "Liter" : "Flasche",
          })),
        ],
    next: null,
    ...custom(),
  }),
}));
import { Route } from "@/routes/betriebsmittel";

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-15T12:00:00Z"));
  conflictAt.mockReturnValue(false);
  fractional.mockReturnValue(false);
  forecast.mockReturnValue(false);
  changedUnit.mockReturnValue(false);
  custom.mockReturnValue(undefined);
  stockTime.mockReturnValue("2026-12-05T12:00:00Z");
  HTMLElement.prototype.scrollIntoView ??= () => {};
});
afterEach(() => {
  vi.useRealTimers();
});

it("nutzt Anfangsstände weder als aktuellen Bestand noch zum Umlagern", async () => {
  stockTime.mockImplementation((site) =>
    site === "nord" ? "2025-10-31T23:00:00Z" : "2025-10-31T22:59:59Z",
  );
  const Page = Route.options.component!;
  render(
    <QueryClientProvider client={new QueryClient()}>
      <Page />
    </QueryClientProvider>,
  );
  const table = await screen.findByRole("table");
  expect(table).toHaveTextContent("9 Pakete");
  expect(table).toHaveTextContent("01.11.25");
  const none = await screen.findByRole("heading", { name: "Ohne Umlagerungsmöglichkeit" });
  expect(none.parentElement).toHaveTextContent("Müllbeutel · Kein vergleichbarer Bestand erfasst");
  fireEvent.keyDown(screen.getByLabelText("Standort"), { key: "Enter" });
  fireEvent.click(await screen.findByRole("option", { name: "West" }));
  expect(await screen.findAllByText("Noch nicht gezählt")).toHaveLength(2);
  expect(screen.getByRole("table")).not.toHaveTextContent("9 Pakete");
});

it("zeigt für einen halben Liter zu 2,01 € denselben Warenwert wie das Sparpotential", async () => {
  fractional.mockReturnValue(true);
  const Page = Route.options.component!;
  render(
    <QueryClientProvider client={new QueryClient()}>
      <Page />
    </QueryClientProvider>,
  );
  const table = await screen.findByRole("table");
  expect(table).toHaveTextContent("0,5 Liter");
  expect(table).toHaveTextContent("1,01 €");
  expect(document.querySelector(".inventory-value")).toHaveTextContent("1,01 €");
});

it("sortiert nach Reichweite und schlägt keine veralteten Bestände zum Umlagern vor", async () => {
  forecast.mockReturnValue(true);
  const Page = Route.options.component!;
  render(
    <QueryClientProvider client={new QueryClient()}>
      <Page />
    </QueryClientProvider>,
  );
  const heading = await screen.findByRole("heading", { name: "Was wird als Nächstes knapp?" });
  const low = heading.parentElement!;
  expect(low).toHaveTextContent(
    /Müllbeutel · 10 Pakete.*weniger als ein Tag.*Papier · 4 Packungen.*3 Tage/,
  );
  expect(low).not.toHaveTextContent("Seife");
  const unavailable = await screen.findByRole("heading", { name: "Ohne Umlagerungsmöglichkeit" });
  expect(unavailable.parentElement).toHaveTextContent("Müllbeutel · Bestand veraltet · Neu zählen");
  expect(screen.queryByRole("heading", { name: /Gesamtbestand Standort/ })).toBeNull();
});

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
  expect(screen.getByText("Was braucht dieser Standort?")).toBeTruthy();
  const low = screen.getByText("Was wird als Nächstes knapp?").parentElement!;
  expect(low).toHaveTextContent("Seife · 4 Flaschen");
  expect(low).toHaveTextContent("Müllbeutel · 9 Pakete");
  expect(low).not.toHaveTextContent("Papier");
  const ost = (await screen.findByRole("heading", { name: "Gesamtbestand Standort Ost" }))
    .parentElement!;
  expect(ost).toHaveTextContent("Seife · 2 Flaschen");
  expect(ost).toHaveTextContent("Seife · 2 Flaschen · Gezählt am 05.12.26");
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

it("bewertet widersprüchliche Bestände nicht und lässt sie bei Umlagerungen aus", async () => {
  conflictAt.mockImplementation((site) => site === "nord");
  const Page = Route.options.component!;
  render(
    <QueryClientProvider client={new QueryClient()}>
      <Page />
    </QueryClientProvider>,
  );
  const table = await screen.findByRole("table");
  expect(table).toHaveTextContent("Widersprüchliche Zählungen");
  expect(table).not.toHaveTextContent(/Flaschen|12,00 €|297,00 €/);
  expect(screen.getByText("Was wird als Nächstes knapp?").parentElement).not.toHaveTextContent(
    "Seife",
  );
  fireEvent.keyDown(screen.getByLabelText("Standort"), { key: "Enter" });
  fireEvent.click(await screen.findByRole("option", { name: "West" }));
  const east = await screen.findByRole("heading", { name: "Gesamtbestand Standort Ost" });
  expect(east.parentElement).toHaveTextContent("Seife · 2 Flaschen");
  expect(screen.getByText("Gesamtbestand Standort Nord").parentElement).not.toHaveTextContent(
    "Seife",
  );
});

function showCounts(readings: Count[]) {
  custom.mockReturnValue({ readings });
  const Page = Route.options.component!;
  render(
    <QueryClientProvider client={new QueryClient()}>
      <Page />
    </QueryClientProvider>,
  );
}

it("aktualisiert die Sieben-Tage-Warnung erst nach 24 Stunden statt beim Tageswechsel ohne neue Zählung", async () => {
  vi.setSystemTime(new Date("2026-12-15T22:59:59Z"));
  showCounts([
    { material_id: "bags", unit: "Paket", value: 16, recorded_at: "2026-12-15T06:00:00Z" },
    { material_id: "bags", unit: "Paket", value: 30, recorded_at: "2026-12-08T06:00:00Z" },
  ]);
  const low = (await screen.findByText("Was wird als Nächstes knapp?")).parentElement!;
  expect(low).not.toHaveTextContent("Müllbeutel");
  vi.setSystemTime(new Date("2026-12-15T23:00:01Z"));
  fireEvent(document, new Event("visibilitychange"));
  expect(low).not.toHaveTextContent("Müllbeutel");
  vi.setSystemTime(new Date("2026-12-16T05:59:59Z"));
  fireEvent(document, new Event("visibilitychange"));
  expect(low).not.toHaveTextContent("Müllbeutel");
  vi.setSystemTime(new Date("2026-12-16T06:00:00Z"));
  fireEvent(document, new Event("visibilitychange"));
  expect(low).toHaveTextContent("Müllbeutel · 16 Pakete");
  expect(low).toHaveTextContent("Noch ca. 7 Tage");
});

it("zählt deaktivierte Artikel nicht als aktuelle Zählung der aktiven Betriebsmittel", async () => {
  showCounts([
    { material_id: "retired", unit: "Paket", value: 16, recorded_at: "2026-12-15T06:00:00Z" },
  ]);
  const missing = (await screen.findByText("Was fehlt?")).parentElement!;
  expect(missing).toHaveTextContent("Noch keine Zählung vorhanden.");
  expect(document.querySelector(".inventory-value")).not.toHaveTextContent("Letzte Zählung");
  expect(screen.getByText("Was wird als Nächstes knapp?").parentElement).not.toHaveTextContent(
    "Kein Engpass",
  );
});

it("gibt nach einem Einheitenwechsel ohne neue Zählung keine Entwarnung", async () => {
  showCounts([
    { material_id: "soap", unit: "Liter", value: 0, recorded_at: "2026-12-15T06:00:00Z" },
  ]);
  const missing = (await screen.findByText("Was fehlt?")).parentElement!;
  expect(missing).not.toHaveTextContent("Kein Nullbestand");
  expect(screen.getByText("Was wird als Nächstes knapp?").parentElement).not.toHaveTextContent(
    "Kein Engpass",
  );
  expect(screen.getByRole("table")).toHaveTextContent("Einheit geändert");
});

it("meldet bei einer ersten Zählung keine gesicherte Sieben-Tage-Reichweite", async () => {
  showCounts([
    { material_id: "bags", unit: "Paket", value: 16, recorded_at: "2026-12-15T06:00:00Z" },
    { material_id: "soap", unit: "Flasche", value: 15, recorded_at: "2026-12-15T06:00:00Z" },
    { material_id: "paper", unit: "Packung", value: 14, recorded_at: "2026-12-15T06:00:00Z" },
  ]);
  const low = (await screen.findByText("Was wird als Nächstes knapp?")).parentElement!;
  expect(low).toHaveTextContent("Reichweite");
  expect(low).not.toHaveTextContent("Kein Engpass");
});

it.each([false, true])(
  "nutzt bei der letzten Zählung den damaligen Standortpreis (Wechsel auf Kisten %s)",
  async (newUnit) => {
    changedUnit.mockReturnValue(newUnit);
    showCounts([
      { material_id: "soap", unit: "Flasche", value: 4, recorded_at: "2026-11-30T22:59:59Z" },
    ]);
    const table = await screen.findByRole("table");
    expect(table).toHaveTextContent("4 Flaschen");
    expect(table).toHaveTextContent("16,00 €");
    if (newUnit) expect(table).toHaveTextContent("In Kisten erneut zählen");
  },
);

it("nutzt ab Mitternacht in Berlin den aktuellen Preis für neue Kisten", async () => {
  changedUnit.mockReturnValue(true);
  showCounts([
    { material_id: "soap", unit: "Flasche", value: 4, recorded_at: "2026-11-30T22:59:59Z" },
    { material_id: "soap", unit: "Kisten", value: 2, recorded_at: "2026-11-30T23:00:00Z" },
  ]);
  const table = await screen.findByRole("table");
  expect(table).toHaveTextContent("2 Kisten");
  expect(table).toHaveTextContent("6,00 €");
  expect(table).not.toHaveTextContent("Einheit geändert");
});

it.each([0, 24])(
  "gibt bei Nullbestand keine Entwarnung, auch mit %i übrigen Paketen",
  async (bags) => {
    showCounts([
      { material_id: "bags", unit: "Paket", value: bags, recorded_at: "2026-12-15T06:00:00Z" },
      { material_id: "bags", unit: "Paket", value: 30, recorded_at: "2026-12-08T06:00:00Z" },
      { material_id: "soap", unit: "Flasche", value: 0, recorded_at: "2026-12-15T06:00:00Z" },
      { material_id: "paper", unit: "Packung", value: 0, recorded_at: "2026-12-15T06:00:00Z" },
    ]);
    const missing = (await screen.findByText("Was fehlt?")).parentElement!;
    expect(missing).toHaveTextContent("Seife · 0 Flaschen");
    expect(missing).toHaveTextContent("Papier · 0 Packungen");
    expect(screen.getByText("Was wird als Nächstes knapp?").parentElement).toHaveTextContent(
      "Bereits fehlende Artikel zuerst prüfen.",
    );
    expect(screen.queryByText(/Kein Engpass/)).toBeNull();
  },
);

it("zeigt zwei Minuten nach der Zählung trotz Tageswechsel keinen aufgebrauchten Vorrat", async () => {
  vi.setSystemTime(new Date("2026-12-15T00:01:00+01:00"));
  showCounts([
    { material_id: "soap", unit: "Flasche", value: 8, recorded_at: "2026-12-07T23:59:00+01:00" },
    { material_id: "soap", unit: "Flasche", value: 1, recorded_at: "2026-12-14T23:59:00+01:00" },
  ]);
  const low = (await screen.findByText("Was wird als Nächstes knapp?")).parentElement!;
  expect(low).toHaveTextContent("Voraussichtlich weniger als ein Tag");
  expect(low).not.toHaveTextContent("Rechnerisch aufgebraucht");
});

it("lässt Zählungen bis zum tatsächlichen Zeitpunkt aus dem aktuellen Bestand", async () => {
  showCounts([
    { material_id: "soap", unit: "Flasche", value: 7, recorded_at: "2026-12-15T11:00:00Z" },
    { material_id: "soap", unit: "Flasche", value: 0, recorded_at: "2026-12-15T12:04:00Z" },
  ]);
  const table = await screen.findByRole("table");
  expect(table).toHaveTextContent("7 Flaschen");
  vi.setSystemTime(new Date("2026-12-15T12:04:00Z"));
  fireEvent(document, new Event("visibilitychange"));
  expect(table).toHaveTextContent("0 Flaschen");
});
