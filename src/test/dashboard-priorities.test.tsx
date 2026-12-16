import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, expect, it, vi } from "vitest";
import { DashboardPriorities } from "@/components/dashboard-priorities";
import type { SavingsReading } from "@/lib/savings-overview";

const { loadComparisonSettings, loadReadingRange, loadSiteReadings } = vi.hoisted(() => ({
  loadComparisonSettings: vi.fn(),
  loadReadingRange: vi.fn(),
  loadSiteReadings: vi.fn().mockResolvedValue({ readings: [], next: null }),
}));
vi.mock("@/lib/site-comparison-data", () => ({ loadComparisonSettings, loadReadingRange }));
vi.mock("@/lib/company-readings", () => ({ loadSiteReadings }));
vi.mock("@/lib/reading-changes", () => ({ listenForReadingChanges: () => undefined }));
vi.mock("@tanstack/react-router", () => ({
  Link: ({ children, search }: { children: ReactNode; search: Record<string, string> }) => (
    <a href={"/uebersichten?" + new URLSearchParams(search)}>{children}</a>
  ),
}));

const basis = { key: "area", label: "m²" };
const soap = { id: "soap", label: "Handseife", unit: "Flaschen", basis };
const sites = ["Innenstadt", "Nord", "West"].map((name) => ({
  id: name,
  name,
  area: "100",
  counts: {},
}));
function series(
  branch: string,
  days: string[],
  values: number[],
  type: "strom" | "wasser" | "betriebsmittel" = "strom",
): SavingsReading[] {
  return values.map((value, i) => ({
    id: branch + type + days[i],
    branch_id: branch,
    recorded_at: "2026-" + days[i] + "T06:00:00+01:00",
    value,
    unit: type === "strom" ? "kWh" : type === "wasser" ? "m³" : soap.unit,
    reading_type: type,
    material_id: type === "betriebsmittel" ? soap.id : null,
  }));
}
const december = ["12-01", "12-02", "12-03", "12-04", "12-05"];
async function show(
  points: SavingsReading[],
  count = 3,
  tariff = "0,39",
  materials = [soap],
  soapPrice?: { standard: string; branches: Record<string, string> },
) {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-12-15T12:00:00Z"));
  loadReadingRange.mockResolvedValue(points);
  loadComparisonSettings.mockResolvedValue({
    sites: sites.slice(0, count),
    prices: { strom: { standard: tariff, branches: {} } },
    metrics: [
      { id: "strom", label: "Strom", unit: "kWh", basis },
      { id: "wasser", label: "Wasser", unit: "Liter", basis },
      { ...soap, tariff: soapPrice },
    ],
    readingPlan: { weekday: 1, strom: true, wasser: true, materials },
  });
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <DashboardPriorities userId="user" companyId="company" companyName="Test" />
    </QueryClientProvider>,
  );
  await act(async () => {
    await vi.advanceTimersByTimeAsync(100);
  });
  return screen.getByRole("list", { name: /Prüfreihenfolge für Innenstadt/ });
}
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  loadSiteReadings.mockResolvedValue({ readings: [], next: null });
  vi.useRealTimers();
});

it("excludes expired counts from shortages and transfer recommendations", async () => {
  loadSiteReadings.mockImplementation(async (site: string) => ({
    readings: [
      {
        material_id: soap.id,
        unit: soap.unit,
        recorded_at: site === "Innenstadt" ? "2025-10-31T23:00:00Z" : "2025-10-31T22:59:59Z",
        value: site === "West" ? 99 : 0,
      },
    ],
    next: null,
  }));
  const list = await show([]);
  expect(list).toHaveTextContent("Handseife fehlt");
  expect(list).toHaveTextContent("01.11.2025");
  expect(screen.getByText("Kein vergleichbarer Bestand erfasst")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Nord" }));
  expect(screen.getByRole("list", { name: /Prüfreihenfolge für Nord/ })).toBeEmptyDOMElement();
  fireEvent.click(screen.getByRole("button", { name: "Innenstadt" }));
  vi.setSystemTime(new Date("2026-12-31T22:59:59Z"));
  await act(async () => {
    await vi.advanceTimersByTimeAsync(15100);
  });
  expect(
    screen.getByRole("list", { name: /Prüfreihenfolge für Innenstadt/ }),
  ).toBeEmptyDOMElement();
});

it.each([
  { peers: [], note: "Kein vergleichbarer Bestand erfasst" },
  {
    peers: series("Nord", ["12-14"], [10], "betriebsmittel").map((r) => ({ ...r, unit: "Liter" })),
    note: "Kein vergleichbarer Bestand erfasst",
  },
  {
    peers: series("Nord", ["12-14"], [0], "betriebsmittel"),
    note: "Kein positiver Bestand gemeldet",
  },
  {
    peers: series("Nord", ["11-09"], [10], "betriebsmittel"),
    note: "Bestand veraltet · Neu zählen",
  },
  {
    peers: series("Nord", ["12-14", "12-07"], [10, 30], "betriebsmittel"),
    note: "Andere Standorte benötigen ihren Bestand selbst",
  },
  {
    peers: series("Nord", ["12-14", "12-14"], [0, 30], "betriebsmittel"),
    note: "Widersprüchliche Zählungen prüfen",
  },
])("distinguishes unavailable donor counts from zero stock ($note)", async ({ peers, note }) => {
  const own = series("Innenstadt", ["12-14"], [0], "betriebsmittel");
  loadSiteReadings.mockImplementation(async (site: string) => ({
    readings: site === "Innenstadt" ? own : peers,
    next: null,
  }));
  await show([...own, ...peers], 2);
  expect(screen.getByText(note)).toBeVisible();
  expect(screen.queryByText(/Eigenbedarf prüfen/)).toBeNull();
});

it("links to the displayed stock and its month even when electricity ranks first", async () => {
  const days = ["12-01", "12-14"];
  const own = series("Innenstadt", ["11-29"], [0], "betriebsmittel");
  const peers = series("Nord", ["12-14"], [10], "betriebsmittel");
  loadSiteReadings.mockImplementation(async (site: string) => ({
    readings: site === "Innenstadt" ? own : peers,
    next: null,
  }));
  const list = await show(
    [...own, ...peers, ...series("Innenstadt", days, [0, 500]), ...series("Nord", days, [0, 100])],
    2,
    "0,39",
    [soap],
    { standard: "9,99", branches: { Nord: "4,99" } },
  );
  expect(within(list).getAllByRole("listitem")[0]).toHaveTextContent("Stromverbrauch prüfen");
  expect(screen.getByText(/Eigenbedarf prüfen/)).toHaveTextContent("14.12.2026");
  expect(screen.getByRole("link", { name: "Preis Handseife" })).toHaveAttribute(
    "href",
    "/uebersichten?standort=Innenstadt&monat=2026-12&artikel=soap",
  );
  expect(screen.getByRole("link", { name: "Bestand Handseife" })).toHaveAttribute(
    "href",
    "/uebersichten?standort=Innenstadt&monat=2026-11&artikel=soap",
  );
  expect(screen.getByRole("link", { name: "Standortvergleich öffnen" })).toHaveAttribute(
    "href",
    "/uebersichten?standort=Innenstadt&monat=2026-11&artikel=soap",
  );
});

it("does not claim a shortage for a zero count in the previous unit", async () => {
  const points = series("Innenstadt", ["12-14"], [0], "betriebsmittel").map((r) => ({
    ...r,
    unit: "Liter",
  }));
  loadSiteReadings.mockResolvedValue({ readings: points, next: null });
  const list = await show(points, 1);
  expect(list).not.toHaveTextContent("Handseife fehlt");
  expect(screen.queryByText("Bestand Handseife")).toBeNull();
});

it("opens the displayed purchase comparison even when electricity ranks first", async () => {
  const days = ["12-01", "12-14"];
  const list = await show(
    [
      ...series("Innenstadt", days, [0, 500]),
      ...series("Nord", days, [0, 100]),
      ...series("Innenstadt", days, [10, 9], "betriebsmittel"),
      ...series("Nord", days, [10, 9], "betriebsmittel"),
    ],
    2,
    "0,39",
    [soap],
    { standard: "9,99", branches: { Nord: "4,99" } },
  );
  expect(within(list).getAllByRole("listitem")[0]).toHaveTextContent("Stromverbrauch prüfen");
  expect(screen.getByText("Preis Handseife")).toBeVisible();
  expect(screen.getByRole("link", { name: "Standortvergleich öffnen" })).toHaveAttribute(
    "href",
    "/uebersichten?standort=Innenstadt&monat=2026-12&artikel=soap",
  );
});

it("keeps a one-litre unpriced difference visible and links to water", async () => {
  const days = ["12-01", "12-14"];
  const list = await show(
    [
      ...series("Innenstadt", days, [0, 32.011], "wasser"),
      ...series("Nord", days, [0, 32.01], "wasser"),
    ],
    2,
  );
  expect(list).toHaveTextContent("Tarif fehlt · 1 Liter Mehrverbrauch");
  expect(screen.getByRole("link", { name: "Standortvergleich öffnen" })).toHaveAttribute(
    "href",
    "/uebersichten?standort=Innenstadt&monat=2026-12&bereich=wasser",
  );
});

it("flags a meter drop across months and clears it after a correction", async () => {
  const points = (value: number) => [
    ...series("Innenstadt", ["12-14", "11-30"], [value, 1000]),
    ...series("Innenstadt", ["12-14"], [34], "wasser"),
    ...series("Nord", ["12-14"], [4]),
    ...series("Nord", ["12-14"], [2], "wasser"),
  ];
  const list = await show(points(2), 2, "0,39", []);
  const row = screen.getByRole("row", { name: /Innenstadt/ });
  expect(row).toHaveTextContent("Strom prüfen");
  expect(row).not.toHaveTextContent("Vollständig");
  expect(screen.getByRole("row", { name: /Nord/ })).toHaveTextContent("Vollständig");
  expect(within(list).getAllByRole("listitem")).toHaveLength(1);
  expect(list).toHaveTextContent("Zählerstand gesunken");
  expect(list).toHaveTextContent("1.000 → 2 kWh");
  expect(within(list).getByRole("link", { name: "Stromzähler prüfen" })).toHaveAttribute(
    "href",
    "/uebersichten?standort=Innenstadt&monat=2026-12&bereich=strom",
  );
  loadReadingRange.mockResolvedValue(points(1050));
  await act(async () => {
    await vi.advanceTimersByTimeAsync(15100);
  });
  expect(row).toHaveTextContent("Vollständig");
  expect(list).toBeEmptyDOMElement();
});

it("flags only differing values at the same instant even without an earlier reading", async () => {
  const [first, second] = series("Innenstadt", ["12-14", "12-14"], [1100, 1120], "wasser");
  const list = await show(
    [
      ...series("Innenstadt", ["12-14", "12-14"], [100, 100]),
      first!,
      { ...second!, id: "other", recorded_at: "2026-12-14T05:00:00Z" },
    ],
    1,
    "0,39",
    [],
  );
  const row = screen.getByRole("row", { name: /Innenstadt/ });
  expect(row).toHaveTextContent("Wasser prüfen");
  expect(row).not.toHaveTextContent(/Strom prüfen|Vollständig/);
  expect(within(list).getAllByRole("listitem")).toHaveLength(1);
  expect(list).toHaveTextContent("14.12.2026, 06:00 Uhr");
  expect(list).toHaveTextContent("1.100 und 1.120 m³");
  expect(list).toHaveTextContent("Widersprüchliche Zählerstände");
  expect(list).not.toHaveTextContent("€");
});

it("keeps older issues visible without invalidating the current week", async () => {
  const list = await show(
    [
      ...series("Innenstadt", ["11-29", "11-30", "12-14", "12-16"], [150, 100, 200, 1]),
      ...series("Innenstadt", ["12-14"], [9], "wasser"),
    ],
    1,
    "0,39",
    [],
  );
  expect(screen.getByRole("row", { name: /Innenstadt/ })).toHaveTextContent("Vollständig");
  expect(within(list).getAllByRole("listitem")).toHaveLength(1);
  expect(list).toHaveTextContent("30.11.2026");
});

it("shows a local spike even when all sites rise equally, and refreshes after correction", async () => {
  const values = (last: number) =>
    sites.flatMap(({ id }) => series(id, december, [0, 10, 20, 30, last]));
  const list = await show(values(50));
  expect(list).toHaveTextContent("Stromverbrauch prüfen");
  expect(list).toHaveTextContent("05.12.2026 · +100 %");
  expect(list).not.toHaveTextContent("0,00 €");
  expect(within(list).getByRole("link")).toHaveAttribute(
    "href",
    "/uebersichten?standort=Innenstadt&monat=2026-12&bereich=strom",
  );
  loadReadingRange.mockResolvedValue(values(40));
  await act(async () => {
    await vi.advanceTimersByTimeAsync(15100);
  });
  expect(list).not.toHaveTextContent("Stromverbrauch prüfen");
});

it("shows the current peer cost for two sites and keeps the selected site isolated", async () => {
  const days = ["12-01", "12-14"];
  const list = await show(
    [...series("Innenstadt", days, [100, 300]), ...series("Nord", days, [100, 200])],
    2,
  );
  expect(list).toHaveTextContent("39,00 €");
  expect(list).not.toHaveTextContent("Jahreshochrechnung");
  fireEvent.click(screen.getByRole("button", { name: "Nord" }));
  expect(screen.getByRole("list", { name: /Prüfreihenfolge für Nord/ })).toBeEmptyDOMElement();
});

it("does not add local spikes to the monetary estimate twice or imply a free tariff", async () => {
  const days = [...december, "12-06"];
  const list = await show([
    ...series("Innenstadt", days, [0, 10, 20, 30, 50, 70]),
    ...series("Nord", days, [0, 5, 10, 15, 20, 25]),
    ...series("West", days, [0, 5, 10, 15, 20, 25]),
    ...series("Innenstadt", days, [0, 1, 2, 3, 5, 7], "wasser"),
    ...series("Nord", days, [0, 1, 2, 3, 4, 5], "wasser"),
    ...series("West", days, [0, 1, 2, 3, 4, 5], "wasser"),
  ]);
  const items = within(list).getAllByRole("listitem");
  expect(items).toHaveLength(2);
  expect(items[0]).toHaveTextContent("Stromverbrauch prüfen");
  expect(items[0]).toHaveTextContent("17,55 €");
  expect(items[0]).toHaveTextContent("+100 %");
  expect(items[1]).toHaveTextContent("Wasserverbrauch prüfen");
  expect(items[1]).toHaveTextContent("Tarif fehlt");
  expect(items[1]).not.toHaveTextContent("0,00 €");
});

it("uses prior months of history to catch both previous and current local stock warnings", async () => {
  const days = ["10-11", "10-18", "10-25", "11-01", "11-08", "12-06"];
  const list = await show(
    [
      ...series("Innenstadt", days, [34, 33, 32, 31, 29, 21], "betriebsmittel"),
      ...series("Innenstadt", days, [0, 10, 20, 30, 50, 90]),
    ],
    1,
  );
  expect(loadReadingRange).toHaveBeenCalledWith("company", "2026-06", "2026-12", expect.anything());
  expect(within(list).getAllByRole("link", { name: "Handseife · Verbrauch prüfen" })).toHaveLength(
    2,
  );
  expect(list).toHaveTextContent("08.11.2026 · +100 %");
  expect(list).toHaveTextContent("06.12.2026 · +100 %");
  expect(within(list).getByRole("link", { name: "Stromverbrauch prüfen" })).toHaveAttribute(
    "href",
    "/uebersichten?standort=Innenstadt&monat=2026-11&bereich=strom",
  );
});

it("reports an unpriced excess even when only two sites are comparable", async () => {
  const days = ["12-01", "12-14"];
  const list = await show(
    [
      ...series("Innenstadt", days, [100, 300]),
      ...series("Nord", days, [100, 200]),
      ...series("Innenstadt", days, [20, 14], "betriebsmittel"),
      ...series("Nord", days, [20, 18], "betriebsmittel"),
    ],
    2,
    "",
  );
  expect(list).toHaveTextContent("Tarif fehlt · 100 kWh Mehrverbrauch");
  expect(list).toHaveTextContent("Einkaufspreis fehlt · 4 Flaschen Mehrverbrauch");
  expect(list).not.toHaveTextContent("0,00 €");
});

it("keeps a previous unpriced month visible without calculating a fictitious cost", async () => {
  const days = ["11-01", "11-30"];
  const list = await show(
    [...series("Innenstadt", days, [100, 300]), ...series("Nord", days, [100, 200])],
    2,
    "",
  );
  expect(list).toHaveTextContent("November 2026");
  expect(list).toHaveTextContent("Tarif fehlt · 100 kWh Mehrverbrauch");
  expect(list).not.toHaveTextContent("0,00 €");
});

it("flags a conflicting count across page boundaries instead of a shortage or price alert", async () => {
  const [zero, positive] = series("Innenstadt", ["12-14", "12-14"], [0, 9], "betriebsmittel");
  const second = { ...positive!, id: "second", recorded_at: "2026-12-14T05:00:00Z" };
  loadSiteReadings.mockImplementation(async (site: string, cursor: unknown) => {
    if (site !== "Innenstadt") return { readings: [], next: null };
    return cursor
      ? { readings: [second], next: null }
      : { readings: [zero], next: { recorded_at: zero!.recorded_at, id: zero!.id } };
  });
  const points = [
    ...series("Innenstadt", ["12-14"], [100]),
    ...series("Innenstadt", ["12-14"], [50], "wasser"),
    zero!,
    second,
  ];
  const list = await show(points, 2, "0,39", [soap], {
    standard: "9,99",
    branches: { Nord: "4,99" },
  });
  const row = screen.getByRole("row", { name: /Innenstadt/ });
  expect(row).toHaveTextContent("0 von 1");
  expect(row).toHaveTextContent("Prüfen");
  expect(list).toHaveTextContent("Handseife · Bestand prüfen");
  expect(list).toHaveTextContent("Widersprüchliche Zählungen");
  expect(list).not.toHaveTextContent(/fehlt|günstiger einkaufen|€/);
  expect(screen.queryByText("Preis Handseife")).toBeNull();
  const fixed = { ...second, value: 0 };
  loadSiteReadings.mockResolvedValue({ readings: [zero, fixed], next: null });
  loadReadingRange.mockResolvedValue([...points.slice(0, -1), fixed]);
  await act(async () => {
    await vi.advanceTimersByTimeAsync(15100);
  });
  expect(row).toHaveTextContent("1 von 1");
  expect(row).toHaveTextContent("Vollständig");
  expect(list).toHaveTextContent("Handseife fehlt");
  expect(list).not.toHaveTextContent("Widersprüchliche Zählungen");
});

it("shows a priced material excess for the previous month with two comparable sites", async () => {
  const days = ["11-01", "11-30"];
  const list = await show(
    [
      ...series("Innenstadt", days, [100, 40], "betriebsmittel"),
      ...series("Nord", days, [100, 99], "betriebsmittel"),
    ],
    2,
    "0,39",
    [soap],
    { standard: "9,99", branches: {} },
  );
  expect(list).toHaveTextContent("Handseife · Verbrauch prüfen");
  expect(list).toHaveTextContent("November 2026");
  expect(list).toHaveTextContent("589,41 €");
  expect(list).not.toHaveTextContent("Standortdurchschnitt");
});

it("ignores an inactive article in weekly checks, shortages, consumption and price alerts", async () => {
  const days = ["12-01", "12-14"];
  const points = [
    ...series("Innenstadt", days, [100, 0], "betriebsmittel"),
    ...series("Nord", days, [100, 99], "betriebsmittel"),
  ];
  loadSiteReadings.mockResolvedValue({ readings: [points[1]], next: null });
  const list = await show(points, 2, "0,39", [], {
    standard: "9,99",
    branches: { Nord: "4,99" },
  });
  expect(loadSiteReadings).not.toHaveBeenCalled();
  expect(list).toBeEmptyDOMElement();
  expect(screen.queryByText(/Handseife/)).toBeNull();
});

it("keeps the previous common checkpoint visible after just one site reports again", async () => {
  const values = sites.flatMap(({ id }, index) =>
    series(id, ["11-02", "11-16"], [0, index ? 1000 : 2000]),
  );
  const list = await show([...values, ...series("Innenstadt", ["11-23"], [3000])]);
  expect(list).toHaveTextContent("390,00 €");
  expect(list).toHaveTextContent("02.11.2026 bis 16.11.2026");
  expect(list).toHaveTextContent("Neuere Einzelablesungen");
  expect(list).not.toHaveTextContent("Jahreshochrechnung");
});

it("keeps a sustained meter warning when the ordinary weeks are more than five months old", async () => {
  const days = Array.from({ length: 32 }, (_, i) =>
    new Date(Date.UTC(2026, 4, 4 + 7 * i)).toISOString().slice(5, 10),
  );
  const list = await show(
    series(
      "Innenstadt",
      days,
      days.map((_, i) => 400 * Math.min(i, 4) + 600 * Math.max(i - 4, 0)),
    ),
    1,
  );
  expect(list).toHaveTextContent("07.12.2026 · +50 %");
  expect(within(list).getAllByRole("link", { name: "Stromverbrauch prüfen" })).toHaveLength(2);
});

it("displays the actual per-unit saving on both sides of the dashboard", async () => {
  const values = sites.flatMap(({ id }) =>
    series(id, ["12-01", "12-14"], [2000, 1000], "betriebsmittel"),
  );
  const list = await show(values, 3, "0,39", [soap], {
    standard: "0,052",
    branches: { Nord: "0,051" },
  });
  expect(list).toHaveTextContent("1,00 €");
  expect(list).toHaveTextContent("0,001 € je Flasche");
  expect(screen.getByText("0,052 € netto")).toBeTruthy();
  expect(screen.getByText("0,051 € netto")).toBeTruthy();
  expect(screen.getByText("0,001 € je Flasche möglich")).toBeTruthy();
});

it("retains the December alert after one extra reading on the first", async () => {
  const values = sites.flatMap(({ id }, index) =>
    series(id, ["11-01", "11-30", "12-14"], [100, 1000, index ? 2000 : 3000]),
  );
  const list = await show([...values, ...series("Innenstadt", ["12-01"], [1140])]);
  expect(within(list).getByRole("link", { name: "Stromverbrauch prüfen" })).toHaveAttribute(
    "href",
    "/uebersichten?standort=Innenstadt&monat=2026-12&bereich=strom",
  );
  expect(list).toHaveTextContent("390,00 €");
  expect(list).toHaveTextContent("30.11.2026 – 14.12.2026");
});

it("retains the monthly alert when a third site submits only one week", async () => {
  const list = await show([
    ...series("Innenstadt", ["11-01", "11-08", "11-30"], [1000, 1250, 3000]),
    ...series("Nord", ["11-01", "11-08", "11-30"], [1000, 1250, 2000]),
    ...series("West", ["11-01", "11-08"], [1000, 1250]),
  ]);
  expect(list).toHaveTextContent("November 2026");
  expect(list).toHaveTextContent("390,00 €");
  expect(list).toHaveTextContent("4.680,00 € pro Jahr");
});

it("retains the shared comparison for stock when only one site counts again", async () => {
  const points = sites.flatMap(({ id }, index) =>
    series(id, ["12-01", "12-08"], [20, index ? 15 : 10], "betriebsmittel"),
  );
  points.push(...series("Innenstadt", ["12-15"], [8], "betriebsmittel"));
  const list = await show(points, 3, "0,39", [soap], { standard: "10", branches: {} });
  expect(list).toHaveTextContent("Handseife · Verbrauch prüfen");
  expect(list).toHaveTextContent("50,00 €");
  expect(list).toHaveTextContent("01.12.2026 bis 08.12.2026");
  expect(list).toHaveTextContent("15.12.2026");
});

it("retains a known purchasing advantage at month rollover instead of claiming a missing quantity", async () => {
  const prior = sites
    .slice(0, 2)
    .flatMap(({ id }) => series(id, ["11-01", "11-30"], [100, 80], "betriebsmittel"));
  const list = await show(
    [
      ...prior,
      ...series("Innenstadt", ["12-01", "12-14"], [0, 200]),
      ...series("Nord", ["12-01", "12-14"], [0, 100]),
    ],
    2,
    "0,39",
    [soap],
    { standard: "9,99", branches: { Nord: "4,99" } },
  );
  const first = within(list).getAllByRole("listitem")[0]!;
  expect(first).toHaveTextContent("Handseife günstiger einkaufen");
  expect(first).toHaveTextContent("November 2026");
  expect(first).toHaveTextContent("100,00 €");
  expect(list).not.toHaveTextContent("Menge fehlt");
  expect(screen.getByRole("link", { name: "Preis Handseife" })).toHaveAttribute(
    "href",
    "/uebersichten?standort=Innenstadt&monat=2026-11&artikel=soap",
  );
  fireEvent.click(screen.getByRole("button", { name: "Nord" }));
  expect(screen.getByRole("list", { name: /Prüfreihenfolge für Nord/ })).toBeEmptyDOMElement();
});

it("keeps measured bottle savings on both sides after switching to cases before a recount", async () => {
  const cases = {
    ...soap,
    unit: "Kisten",
    tariff: { standard: "30", branches: { Nord: "21" } },
    pastPrices: { Flaschen: { standard: "4", branches: { Nord: "2" } } },
  };
  loadComparisonSettings.mockResolvedValueOnce({
    currentMonth: "2026-12",
    sites: sites.slice(0, 2),
    metrics: [
      { id: "strom", label: "Strom", unit: "kWh", basis },
      { id: "wasser", label: "Wasser", unit: "Liter", basis },
      cases,
    ],
    readingPlan: { weekday: 1, strom: true, wasser: true, materials: [cases] },
  });
  let counts = sites
    .slice(0, 2)
    .flatMap(({ id }) => series(id, ["12-01", "12-08"], [20, 10], "betriebsmittel"));
  loadSiteReadings.mockImplementation(async (id: string) => ({
    readings: counts.filter((r) => r.branch_id === id),
    next: null,
  }));
  const list = await show(counts, 2);
  expect(list).toHaveTextContent("Handseife günstiger einkaufen");
  expect(list).toHaveTextContent("20,00 €");
  expect(list).toHaveTextContent("2,00 € je Flasche");
  expect(screen.getByText("2,00 € je Flasche möglich")).toBeVisible();
  expect(screen.getByRole("link", { name: "Preis Handseife" })).toHaveAttribute(
    "href",
    "/uebersichten?standort=Innenstadt&monat=2026-12&artikel=soap",
  );
  expect(list).not.toHaveTextContent(/Kiste|wird knapp/);

  // The next count in cases must not be subtracted from the last bottle count.
  const recounted = sites
    .slice(0, 2)
    .flatMap(({ id }) =>
      series(id, ["12-14"], [2], "betriebsmittel").map((r) => ({ ...r, unit: "Kisten" })),
    );
  counts = [...counts, ...recounted];
  loadReadingRange.mockResolvedValue(counts);
  await act(async () => {
    await vi.advanceTimersByTimeAsync(15100);
  });
  expect(list).not.toHaveTextContent(/Flasche|20,00 €|72,00 €|90,00 €/);
  expect(list).toHaveTextContent("9,00 € je Kiste günstiger · Menge fehlt");
});

it("ranks purchasing savings for both measured periods using their own target month", async () => {
  const counts = sites
    .slice(0, 2)
    .flatMap(({ id }) => series(id, ["11-01", "11-30", "12-14"], [100, 80, 78], "betriebsmittel"));
  const list = await show(counts, 2, "0,39", [soap], {
    standard: "9,99",
    branches: { Nord: "4,99" },
  });
  const items = within(list).getAllByRole("listitem");
  expect(items).toHaveLength(2);
  expect(items[0]).toHaveTextContent("100,00 €");
  expect(items[1]).toHaveTextContent("10,00 €");
  expect(within(items[0]!).getByRole("link")).toHaveAttribute(
    "href",
    "/uebersichten?standort=Innenstadt&monat=2026-11&artikel=soap",
  );
  expect(within(items[1]!).getByRole("link")).toHaveAttribute(
    "href",
    "/uebersichten?standort=Innenstadt&monat=2026-12&artikel=soap",
  );
});

it("flags a material with less than 24 hours left even when ten units are still counted", async () => {
  const counts = series("Innenstadt", ["12-08", "12-15"], [80, 10], "betriebsmittel");
  loadSiteReadings.mockImplementation(async (site: string) => ({
    readings: site === "Innenstadt" ? counts : [],
    next: null,
  }));
  const list = await show(counts, 2);
  expect(list).toHaveTextContent("Handseife wird knapp");
  expect(list).toHaveTextContent("10 Flaschen");
  expect(list).toHaveTextContent("Voraussichtlich weniger als ein Tag");
  expect(list).not.toHaveTextContent("Handseife fehlt");
  expect(within(list).getByRole("link")).toHaveAttribute(
    "href",
    "/uebersichten?standort=Innenstadt&monat=2026-12&artikel=soap",
  );
  fireEvent.click(screen.getByRole("button", { name: "Nord" }));
  expect(screen.getByRole("list", { name: /Prüfreihenfolge für Nord/ })).toBeEmptyDOMElement();
});

it("updates the selected site's weekly status across two Berlin day changes", async () => {
  await show(
    [...series("Nord", ["12-14"], [100]), ...series("Nord", ["12-14"], [90], "wasser")],
    2,
    "0,39",
    [],
  );
  fireEvent.click(screen.getByRole("button", { name: "Nord" }));
  const verify = (status: string) => {
    expect(screen.getByRole("row", { name: /Nord/ })).toHaveTextContent(status);
    expect(screen.getByRole("button", { name: "Nord" })).toHaveAttribute("aria-pressed", "true");
  };
  verify("Vollständig");
  const resume = async (date: string) => {
    vi.setSystemTime(new Date(date));
    await act(async () => {
      document.dispatchEvent(new Event("visibilitychange"));
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(100);
    });
  };
  await resume("2026-12-20T23:00:00Z");
  verify("Offen");
  await resume("2026-12-21T23:00:00Z");
  verify("Überfällig");
});

it("does not mistake an unconfirmed small quantity for a known shortage", async () => {
  const counts = series("Innenstadt", ["12-15"], [1], "betriebsmittel");
  loadSiteReadings.mockResolvedValue({ readings: counts, next: null });
  const list = await show(counts, 1);
  expect(list).toBeEmptyDOMElement();
});

it("removes a transfer suggestion and warns the donor at the exact seven-day limit", async () => {
  const counts = [
    ...series("Innenstadt", ["12-15"], [0], "betriebsmittel"),
    ...series("Nord", ["12-08", "12-15"], [29, 15], "betriebsmittel").map((row) => ({
      ...row,
      recorded_at: row.recorded_at.replace("06:00", "01:01"),
    })),
  ];
  loadSiteReadings.mockImplementation(async (site: string) => ({
    readings: counts.filter((row) => row.branch_id === site),
    next: null,
  }));
  await show(counts, 2);
  expect(screen.getByText(/Eigenbedarf prüfen/)).toBeVisible();
  await act(async () => {
    await vi.advanceTimersByTimeAsync(60_000);
  });
  expect(screen.queryByText(/Eigenbedarf prüfen/)).toBeNull();
  expect(screen.getByText(/benötigen ihren Bestand selbst/)).toBeVisible();
  fireEvent.click(screen.getByRole("button", { name: "Nord" }));
  const list = screen.getByRole("list", { name: /Prüfreihenfolge für Nord/ });
  expect(list).toHaveTextContent("Handseife wird knapp");
  expect(list).toHaveTextContent("Noch ca. 7 Tage");
});

it("skips a deactivated meter in the live plan without hiding the archived period", async () => {
  const settings = {
    sites: sites.slice(0, 2),
    prices: { strom: { standard: "0,39", branches: {} } },
    metrics: [
      { id: "strom", label: "Strom", unit: "kWh", basis },
      { id: "wasser", label: "Wasser", unit: "Liter", basis },
    ],
    readingPlan: { weekday: 1, strom: true, wasser: true, materials: [] },
  };
  const observations = (dates: string[]) => [
    ...series("Innenstadt", dates, [0, 500]),
    ...series("Nord", dates, [0, 100]),
  ];
  loadComparisonSettings.mockResolvedValueOnce({
    ...settings,
    readingPlan: { ...settings.readingPlan, strom: false },
    currentMonth: "2026-12",
    closedMonths: { "2026-11": { settings, readings: observations(["11-01", "11-30"]) } },
  });
  const list = await show(
    [...observations(["12-01", "12-14"]), ...series("Innenstadt", ["12-14"], [5], "wasser")],
    2,
  );
  expect(screen.getByRole("row", { name: /Innenstadt/ })).toHaveTextContent("Vollständig");
  const meters = within(list).getAllByRole("link", { name: "Stromverbrauch prüfen" });
  expect(meters).toHaveLength(1);
  expect(meters[0]).toHaveAttribute(
    "href",
    "/uebersichten?standort=Innenstadt&monat=2026-11&bereich=strom",
  );
});

it("only shows a later reading once its actual instant arrives", async () => {
  const list = await show(
    [
      ...series("Innenstadt", ["12-01", "12-15"], [0, 500]).map((row, i) =>
        i ? { ...row, recorded_at: "2026-12-15T12:04:00Z" } : row,
      ),
      ...series("Nord", ["12-01", "12-15"], [0, 100]).map((row, i) =>
        i ? { ...row, recorded_at: "2026-12-15T12:04:00Z" } : row,
      ),
      ...series("Innenstadt", ["12-14"], [5], "wasser"),
    ],
    2,
    "0,39",
    [],
  );
  expect(screen.getByRole("row", { name: /Innenstadt/ })).toHaveTextContent("Teilweise");
  expect(list).not.toHaveTextContent("156,00 €");
  vi.setSystemTime(new Date("2026-12-15T12:04:00Z"));
  fireEvent(document, new Event("visibilitychange"));
  expect(screen.getByRole("row", { name: /Innenstadt/ })).toHaveTextContent("Vollständig");
  expect(list).toHaveTextContent("156,00 €");
});

it.each([
  { unit: "Kisten", own: "120", best: "20", peer: "Nord", tip: "100,00 € je Kiste" },
  { unit: "Kisten", own: "5", best: "3", peer: "Nord", tip: "2,00 € je Kiste" },
  { unit: "Flaschen", own: "6", best: "4", peer: "Nord", tip: "2,00 € je Flasche" },
  { unit: "Flaschen", own: "5", best: "2", peer: "Nord", tip: "3,00 € je Flasche" },
  { unit: "Flaschen", own: "5", best: "3", peer: "West", tip: "2,00 € je Flasche" },
  { unit: "Flasche", own: "5,00", best: "3,00", peer: "Nord", tip: null },
])(
  "compares the current $unit quote ($own vs $best at $peer) with the archived purchase",
  async ({ unit, own, best, peer, tip }) => {
    const period = (unit: string, standard: string, price: string, other: string) => {
      const item = { ...soap, unit, tariff: { standard, branches: { [other]: price } } };
      return {
        sites,
        metrics: [
          { id: "strom", label: "Strom", unit: "kWh", basis },
          { id: "wasser", label: "Wasser", unit: "Liter", basis },
          item,
        ],
        readingPlan: { weekday: 1, strom: true, wasser: true, materials: [item] },
      };
    };
    const old = sites.flatMap(({ id }) =>
      series(id, ["11-01", "11-30"], [100, id === "Innenstadt" ? 80 : 90], "betriebsmittel"),
    );
    loadComparisonSettings.mockResolvedValueOnce({
      ...period(unit, own, best, peer),
      currentMonth: "2026-12",
      closedMonths: {
        "2026-11": { settings: period("Flaschen", "5", "3", "Nord"), readings: old },
      },
    });
    const current = sites.flatMap(({ id }) =>
      series(id, ["12-14"], [40], "betriebsmittel").map((row) => ({ ...row, unit })),
    );
    const list = await show(current);
    const items = within(list).getAllByRole("listitem");
    expect(items[0]).toHaveTextContent("50,00 €");
    expect(items[1]).toHaveTextContent("20,00 €");
    expect(items[1]).toHaveTextContent("November 2026");
    expect(items[1]).toHaveTextContent("2,00 € je Flasche");
    const priceLink = screen.getByRole("link", { name: "Preis Handseife" });
    if (tip === null) {
      expect(items).toHaveLength(2);
      expect(list).not.toHaveTextContent("Menge fehlt");
      expect(priceLink).toHaveAttribute(
        "href",
        "/uebersichten?standort=Innenstadt&monat=2026-11&artikel=soap",
      );
      return;
    }
    expect(items).toHaveLength(3);
    const live = items[2]!;
    expect(live).toHaveTextContent("Dezember 2026");
    expect(live).toHaveTextContent("Konditionen von " + peer);
    expect(live.querySelector("strong")).toHaveTextContent("Betrag offen");
    expect(live).toHaveTextContent(tip + " günstiger · Menge fehlt");
    expect(priceLink).toHaveAttribute(
      "href",
      "/uebersichten?standort=Innenstadt&monat=2026-12&artikel=soap",
    );
    expect(screen.getByText(tip + " möglich")).toBeVisible();
  },
);
