import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ComponentType, ReactNode } from "react";
import { act, cleanup, fireEvent, render, within } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";

const { loadComparisonSettings, loadComparisonReadings } = vi.hoisted(() => ({
  loadComparisonSettings: vi.fn(),
  loadComparisonReadings: vi.fn(),
}));
vi.mock("@/lib/site-comparison-data", () => ({ loadComparisonSettings, loadComparisonReadings }));
vi.mock("@/components/app-shell", () => ({
  AppShell: ({ children }: { children: ReactNode }) => children,
}));
vi.mock("@/components/sign-out-button", () => ({ SignOutButton: () => null }));
vi.mock("@tanstack/react-router", () => ({
  createFileRoute: () => (options: { component: ComponentType }) => ({
    options,
    useSearch: () => ({}),
    useRouteContext: () => ({ access: { userId: "u", companyId: "c", companyName: "Test" } }),
  }),
  Link: ({ children }: { children: ReactNode }) => children,
}));
import { Route } from "@/routes/uebersichten";

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it("keeps the archived price and closing while refreshing the live reading sharing its ID", async () => {
  // The tooltip measures its anchor in browsers; jsdom has no layout engine.
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-12-03T08:00:00Z"));
  const sites = [
    { id: "a", name: "A", area: "100", counts: {} },
    { id: "b", name: "B", area: "100", counts: {} },
    { id: "c", name: "C", area: "200", counts: {} },
  ];
  const original = {
    sites,
    prices: { strom: { standard: "0,39", branches: { b: "0,24" } } },
    earliest: "2026-11",
    metrics: [{ id: "strom", label: "Strom", unit: "kWh", basis: { key: "area", label: "m²" } }],
  };
  let consumption = 1400;
  const samples = (month: string) =>
    sites.flatMap((s, i) => {
      // A legacy closing reading on Dec 1 was captured at import.
      const closing = [1000, consumption, 1600][i]!;
      const entries = [
        ["2026-11-05", 0],
        ["2026-11-26", 700],
        ["2026-12-01", closing],
        ["2026-12-03", closing + (consumption === 1400 ? 160 : [1000, 800, 1600][i]!)],
      ] as const;
      return entries.flatMap(([day, value]) => {
        if (!day.startsWith(month) && !(month === "2026-11" && day === "2026-12-01")) return [];
        return [
          {
            id: s.id + day,
            branch_id: s.id,
            value,
            unit: "kWh",
            recorded_at: day + "T08:00:00Z",
            reading_type: "strom",
            material_id: null,
          },
        ];
      });
    });
  const closedMonths = { "2026-11": { settings: original, readings: samples("2026-11") } };
  loadComparisonSettings.mockResolvedValue({
    ...original,
    closedMonths,
    prices: { strom: { standard: "0,39", branches: {} } },
  });
  loadComparisonReadings.mockImplementation(async (_company, month) => samples(month));
  const Page = Route.options.component!;
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <Page />
    </QueryClientProvider>,
  );
  await act(async () => {
    await vi.advanceTimersByTimeAsync(100);
  });
  const b = document.querySelector<HTMLDetailsElement>('details[aria-label="B"]')!;
  const deviation = within(b).getByText("+40 %", { normalizer: (t) => t.replace(/\s/g, " ") });
  fireEvent.focus(deviation);
  const tip = document.querySelector('[role="tooltip"]')!;
  expect(tip).toHaveTextContent("November");
  expect(tip).toHaveTextContent("1.400 kWh ÷ 100 m² = 14 kWh pro m²");
  expect(tip).toHaveTextContent(
    "(1.400 + 1.000 + 1.600) kWh ÷ 400 m² Gesamtfläche = 10 kWh pro m²",
  );
  expect(tip).toHaveTextContent("14 ÷ ((1.400 + 1.000 + 1.600) ÷ 400) × 100 % ≈ 140 %");
  expect(tip).toHaveTextContent("140 % − 100 % = +40 %");
  fireEvent.blur(deviation);
  fireEvent.click(b.querySelector("summary")!);
  expect(b.open).toBe(true);
  expect(b.querySelector("details")).toBeNull();
  expect(within(b).queryByText(/Ø je Messzeitraum/)).toBeNull();
  expect(b.querySelector(".site-history-values")).toBeNull();
  const table = within(b).getByRole("table", { name: "November 2026" });
  const december = within(b).getByRole("table", { name: "Dezember 2026" });
  expect(within(table).getByText("05.11.2026")).toBeTruthy();
  expect(within(table).queryByText("01.12.2026")).toBeNull();
  expect(within(december).getByText("01.12.2026")).toBeTruthy();
  expect(
    within(table)
      .getAllByRole("columnheader")
      .map((th) => th.textContent),
  ).toEqual(["Datum", "Uhrzeit", "Stand", "Einheit", "Verbrauch zur letzten Ablesung"]);
  expect(within(december).getByText("1.400")).toBeTruthy();
  expect(table).toHaveTextContent("144,00 €");
  const excess = within(table).getByText("144,00 €").parentElement!;
  fireEvent.focus(excess);
  expect(document.querySelector('[role="tooltip"]')).toHaveTextContent("Verbrauch B");
  expect(document.querySelector('[role="tooltip"]')).toHaveTextContent(
    "Verbrauch C · auf 100 m² umgerechnet",
  );
  expect(document.querySelector('[role="tooltip"]')).toHaveTextContent(
    "1.400 kWh − 800 kWh ≈ 600 kWh",
  );
  fireEvent.blur(excess);
  expect(table).toHaveTextContent("Stromverbrauch B");
  expect(table).toHaveTextContent("Niedrigster Verbrauch pro m²: C mit 8,00 kWh pro m²");
  const best = within(table).getByText("14,00 kWh pro m²");
  fireEvent.focus(best);
  expect(document.querySelector('[role="tooltip"]')).toHaveTextContent(
    "1.600 kWh ÷ 200 m² ≈ 8 kWh/m²",
  );
  expect(document.querySelector('[role="tooltip"]')).not.toHaveTextContent("%");
  fireEvent.blur(best);
  expect(within(table).queryByText("Mehrkosten pro Jahr")).toBeNull();
  expect(table).toHaveTextContent("75 % höherer Verbrauch");
  expect(table).toHaveTextContent("pro m² gegenüber C");
  const comparison = within(december).getByText("100 % höherer Verbrauch");
  fireEvent.focus(comparison);
  expect(document.querySelector('[role="tooltip"]')).toHaveTextContent("100 % mehr pro m²");
  expect(
    Array.from(document.querySelectorAll('[role="tooltip"] section b'), (node) => node.textContent),
  ).toEqual(["Verbrauch B pro m²", "Verbrauch C pro m²"]);
  expect(document.querySelector('[role="tooltip"]')).toHaveTextContent(
    "160 kWh ÷ 100 m² ≈ 1,6 kWh/m²",
  );
  expect(document.querySelector('[role="tooltip"]')).toHaveTextContent(
    "160 kWh ÷ 200 m² ≈ 0,8 kWh/m²",
  );
  fireEvent.blur(comparison);
  consumption = 800;
  await act(async () => {
    await vi.advanceTimersByTimeAsync(15_100);
  });
  const a = document.querySelector<HTMLDetailsElement>('details[aria-label="A"]')!;
  expect(within(a).getByText("+17,6 %", { normalizer: (t) => t.replace(/\s/g, " ") })).toBeTruthy();
  expect(b.open).toBe(true);
  expect(within(december).getByText("800")).toBeTruthy();
  expect(december).toHaveTextContent("0,00 €");
  expect(december).toHaveTextContent("gleichauf mit C");
  expect(table).toHaveTextContent("144,00 €");
  expect(table).toHaveTextContent("75 % höherer Verbrauch");
  expect(deviation).toHaveTextContent("+40 %");
  expect(loadComparisonReadings.mock.calls.length).toBeGreaterThan(1);
  HTMLElement.prototype.scrollIntoView ??= () => {};
  const page = within(document.body);
  const picker = page.getByRole("combobox", { name: "Monat" });
  expect(picker).toHaveTextContent("Alle Monate");
  expect(page.getByText("November 2026 bis Dezember 2026")).toBeTruthy();
  fireEvent.keyDown(picker, { key: "Enter" });
  fireEvent.click(page.getByRole("option", { name: "November" }));
  expect(picker).toHaveTextContent("November");
  for (const card of document.querySelectorAll(".site-history-card")) {
    expect(card.querySelectorAll("caption")).toHaveLength(1);
    expect(card.querySelector("caption")).toHaveTextContent("November 2026");
    expect(card.querySelector(".site-history-months")).not.toHaveTextContent(/Oktober|Dezember/);
  }
  expect(b.querySelector("caption")).toHaveTextContent("November 2026");
  fireEvent.keyDown(picker, { key: "Enter" });
  fireEvent.click(page.getByRole("option", { name: "Alle Monate" }));
  expect(picker).toHaveTextContent("Alle Monate");
  client.clear();
});

it("adds an optional region picker and keeps the original site comparison as the default", async () => {
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  HTMLElement.prototype.scrollIntoView ??= () => {};
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-12-15T08:00:00Z"));
  const sites = [
    { id: "a", name: "Innenstadt", area: "100", counts: {} },
    { id: "b", name: "West", area: "100", counts: {} },
  ];
  const settings = {
    sites,
    metrics: [{ id: "strom", label: "Strom", unit: "kWh", basis: { key: "area", label: "m²" } }],
    earliest: "2026-11",
    prices: { strom: { standard: "0,39", branches: {} } },
    regions: sites.map((site, i) => ({ name: "Harz " + (i + 1), sites: [site] })),
  };
  let high = 200;
  const samples = (month: string) =>
    sites.flatMap((site, i) =>
      [0, i ? 100 : month === "2026-11" ? 200 : high].map((value, j) => ({
        id: month + site.id + j,
        branch_id: site.id,
        value: value + (month === "2026-11" ? 0 : i ? 100 : 200),
        unit: "kWh",
        recorded_at: month + (j ? "-12" : "-01") + "T06:00:00Z",
        reading_type: "strom",
        material_id: null,
      })),
    );
  const frozen = { settings, readings: samples("2026-11") };
  loadComparisonSettings.mockResolvedValue({ ...settings, closedMonths: { "2026-11": frozen } });
  loadComparisonReadings.mockImplementation(async (_company, month) => samples(month));
  const Page = Route.options.component!;
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const page = render(
    <QueryClientProvider client={client}>
      <Page />
    </QueryClientProvider>,
  );
  const advance = (ms: number) =>
    act(async () => {
      await vi.advanceTimersByTimeAsync(ms);
    });
  await advance(100);
  expect(document.querySelectorAll(".site-history-card")).toHaveLength(2);
  expect(page.getByRole("combobox", { name: "Monat" })).toHaveTextContent("Alle Monate");
  const open = () =>
    fireEvent.keyDown(page.getByRole("combobox", { name: "Alle Regionen" }), { key: "Enter" });
  open();
  fireEvent.click(page.getByRole("option", { name: /Alle Regionen/ }));
  expect(page.getByRole("combobox", { name: "Monat" })).toHaveTextContent("November");
  expect(page.getByRole("complementary")).toHaveTextContent("39,00 €");
  high = 300;
  loadComparisonSettings.mockResolvedValue({
    ...settings,
    regions: settings.regions.map((r) => ({ ...r, name: "Neu " + r.name })),
    closedMonths: { "2026-11": frozen },
  });
  await advance(15_100);
  expect(page.getByRole("complementary")).toHaveTextContent("39,00 €");
  open();
  fireEvent.click(page.getByRole("option", { name: /Harz 2/ }));
  expect(page.getByRole("table", { name: "Verbrauch in Harz 2" })).toHaveTextContent("West");
  fireEvent.keyDown(page.getByRole("combobox", { name: "Monat" }), { key: "Enter" });
  fireEvent.click(page.getByRole("option", { name: "Dezember" }));
  await advance(100);
  expect(page.getByRole("complementary")).toHaveTextContent("Neu Harz 1");
  expect(page.getByRole("complementary")).toHaveTextContent("78,00 €");
  fireEvent.click(page.getByRole("button", { name: "Alle Standorte" }));
  await advance(100);
  expect(page.getByRole("combobox", { name: "Monat" })).toHaveTextContent("Alle Monate");
  expect(document.querySelectorAll(".site-history-card")).toHaveLength(2);
  loadComparisonSettings.mockResolvedValue({ ...settings, regions: [] });
  await advance(60_100);
  expect(page.queryByRole("combobox", { name: "Alle Regionen" })).toBeNull();
  expect(document.querySelectorAll(".site-history-card")).toHaveLength(2);
  client.clear();
});

it("retains the first month's opening reading without offering a fifteenth calendar month", async () => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-12-31T22:59:58Z"));
  const site = { id: "a", name: "West", area: "100", counts: {} };
  loadComparisonSettings.mockResolvedValue({
    sites: [site],
    earliest: "2025-10",
    metrics: [{ id: "strom", label: "Strom", unit: "kWh", basis: { key: "area", label: "m²" } }],
  });
  loadComparisonReadings.mockImplementation(async (_company, month: string) => [
    {
      id: month,
      branch_id: site.id,
      value: month === "2025-10" ? 100 : month === "2025-11" ? 160 : 300,
      unit: "kWh",
      recorded_at: month + "-12T08:00:00Z",
    },
  ]);
  const Page = Route.options.component!;
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <Page />
    </QueryClientProvider>,
  );
  await act(async () => {
    await vi.advanceTimersByTimeAsync(100);
  });
  const card = document.querySelector<HTMLDetailsElement>("#vergleich-a")!;
  fireEvent.click(card.querySelector("summary")!);
  expect(card.querySelectorAll("caption")).toHaveLength(14);
  expect(card).not.toHaveTextContent("Oktober 2025");
  expect(within(card).getByRole("table", { name: "November 2025" })).toHaveTextContent("60 kWh");
  await act(async () => {
    await vi.advanceTimersByTimeAsync(15_100);
  });
  // The new month's query can briefly replace the grid with a loading state.
  await act(async () => {
    await vi.advanceTimersByTimeAsync(100);
  });
  const updated = document.querySelector<HTMLDetailsElement>("#vergleich-a")!;
  if (!updated.open) fireEvent.click(updated.querySelector("summary")!);
  expect(updated.querySelectorAll("caption")).toHaveLength(14);
  expect(updated).not.toHaveTextContent("November 2025");
  expect(updated).toHaveTextContent("Januar 2027");
  expect(within(updated).getByRole("table", { name: "Dezember 2025" })).toHaveTextContent(
    "140 kWh",
  );
  client.clear();
});

it("enables an empty comparison immediately after the first reading signal", async () => {
  const { notifyReadingChange } = await import("@/lib/reading-changes");
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-12-03T08:00:00Z"));
  let earliest: string | null = null;
  loadComparisonSettings.mockImplementation(async () => ({
    sites: [{ id: "nord", name: "Nord", area: "100", counts: {} }],
    prices: { strom: { standard: "0,39", branches: {} } },
    earliest,
    metrics: [{ id: "strom", label: "Strom", unit: "kWh", basis: { key: "area", label: "m²" } }],
  }));
  loadComparisonReadings.mockReset().mockResolvedValue([]);
  const Page = Route.options.component!;
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <Page />
    </QueryClientProvider>,
  );
  await act(async () => {
    await vi.advanceTimersByTimeAsync(100);
  });
  expect(loadComparisonReadings).not.toHaveBeenCalled();
  const nord = () => document.querySelector<HTMLDetailsElement>('details[aria-label="Nord"]')!;
  fireEvent.click(nord().querySelector("summary")!);
  await act(async () => { await vi.advanceTimersByTimeAsync(10); });
  expect(nord().open).toBe(true);
  earliest = "2026-12";
  notifyReadingChange();
  await act(async () => {
    await vi.advanceTimersByTimeAsync(300);
  });
  expect(loadComparisonReadings).toHaveBeenCalledTimes(1);
  expect(loadComparisonReadings.mock.calls[0]?.slice(0, 3)).toEqual(["c", "2026-12", "strom"]);
  await act(async () => { await vi.advanceTimersByTimeAsync(100); });
  expect(nord().open).toBe(true);
  client.clear();
});

it("shows a real litre of water and never labels a small nonzero deviation as zero", async () => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-12-15T08:00:00Z"));
  const sites = ["a", "b", "c"].map((id) => ({
    id,
    name: id,
    area: "100",
    counts: { seats: "20" },
  }));
  loadComparisonSettings.mockResolvedValue({
    sites,
    earliest: "2026-12",
    metrics: [
      { id: "strom", label: "Strom", unit: "kWh", basis: { key: "area", label: "m²" } },
      { id: "wasser", label: "Wasser", unit: "Liter", basis: { key: "seats", label: "Sitzplatz" } },
    ],
  });
  loadComparisonReadings.mockImplementation(async (_company, month, metric) =>
    metric === "strom"
      ? []
      : sites.flatMap(({ id }) =>
          [10, 10.001, id === "a" ? 42.011 : 42.01].map((value, i) => ({
            id: id + i,
            branch_id: id,
            value,
            unit: "m³",
            recorded_at: month + "-0" + (i + 1) + "T06:00:00Z",
          })),
        ),
  );
  const Page = Route.options.component!;
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const page = render(
    <QueryClientProvider client={client}>
      <Page />
    </QueryClientProvider>,
  );
  const advance = () =>
    act(async () => {
      await vi.advanceTimersByTimeAsync(100);
    });
  await advance();
  fireEvent.click(page.getByRole("button", { name: "Wasser" }));
  await advance();
  const own = page.container.querySelector("#vergleich-a")!;
  expect(own.querySelectorAll("tbody")[1]).toHaveTextContent("0,001 m³");
  expect(own.querySelector(".site-history-months")).toHaveTextContent("+0,002 %");
  expect(page.container.querySelector("#vergleich-b .site-history-months")).toHaveTextContent(
    "-0,001 %",
  );
  client.clear();
});

it("freezes material units, prices, capacity and regions even after the article is retired", async () => {
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  HTMLElement.prototype.scrollIntoView ??= () => {};
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-12-15T08:00:00Z"));
  const sites = ["Innenstadt", "West", "Nord"].map((name) => ({
    id: name,
    name,
    area: "100",
    counts: { seats: "20" },
  }));
  const soap = {
    id: "soap",
    label: "Handseife",
    unit: "Flaschen",
    tariff: { standard: "5", branches: { Innenstadt: "7" } },
    basis: { key: "seats", label: "Sitzplatz" },
  };
  const power = { id: "strom", label: "Strom", unit: "kWh", basis: { key: "area", label: "m²" } };
  const original = {
    sites,
    metrics: [power, soap],
    readingPlan: { materials: [soap] },
    regions: sites.map((site, i) => ({ name: "Harz " + (i + 1), sites: [site] })),
  };
  const readings = sites.flatMap(({ id }, i) =>
    [10, i === 0 ? 6 : 8].map((value, j) => ({
      id: id + j,
      branch_id: id,
      value,
      unit: "Flaschen",
      recorded_at: "2026-11-" + (j ? "30" : "01") + "T06:00:00Z",
      reading_type: "betriebsmittel",
      material_id: soap.id,
    })),
  );
  const cases = { ...soap, unit: "Kisten", tariff: { standard: "35", branches: {} } };
  const live = {
    sites: sites.map((site) => ({ ...site, counts: { seats: "40" } })),
    earliest: "2026-11",
    metrics: [power, cases],
    readingPlan: { materials: [cases] },
    regions: [],
    closedMonths: { "2026-11": { settings: original, readings } },
  };
  loadComparisonSettings.mockResolvedValue(live);
  loadComparisonReadings.mockReset().mockResolvedValue([]);
  const Page = Route.options.component!;
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const page = render(
    <QueryClientProvider client={client}>
      <Page />
    </QueryClientProvider>,
  );
  const advance = (ms: number) =>
    act(async () => {
      await vi.advanceTimersByTimeAsync(ms);
    });
  await advance(100);
  const choose = (label: string, option: RegExp) => {
    fireEvent.keyDown(page.getByRole("combobox", { name: label }), { key: "Enter" });
    fireEvent.click(page.getByRole("option", { name: option }));
  };
  choose("Betriebsmittel", /Handseife/);
  await advance(100);
  const card = page.container.querySelector<HTMLDetailsElement>("#vergleich-Innenstadt")!;
  fireEvent.click(card.querySelector("summary")!);
  const november = within(card).getByRole("table", { name: "November 2026" });
  expect(november).toHaveTextContent("14,00 €");
  expect(november).toHaveTextContent("0,20 Flaschen pro Sitzplatz");
  expect(november).not.toHaveTextContent("Kisten");
  choose("Monat", /November/);
  loadComparisonReadings.mockClear();
  loadComparisonSettings.mockResolvedValue({
    ...live,
    metrics: [power],
    readingPlan: { materials: [] },
  });
  await advance(15_100);
  expect(within(card).getByRole("table", { name: "November 2026" })).toHaveTextContent("14,00 €");
  expect(loadComparisonReadings).not.toHaveBeenCalled();
  choose("Alle Regionen", /Alle Regionen/);
  expect(page.getByRole("table", { name: "Preisvergleich · Handseife" })).toHaveTextContent(
    "7,00 €",
  );
  expect(page.getByText("November 2026 · Nettopreise je Flasche")).toBeVisible();
  expect(page.getByText("Preise im November 2026")).toBeVisible();
  choose("Monat", /Dezember/);
  expect(page.getByText("In diesem Monat sind keine Regionen hinterlegt.")).toBeVisible();
  expect(page.queryByRole("table", { name: "Preisvergleich · Handseife" })).toBeNull();
  client.clear();
});

it("changes to the archived comparison at Berlin midnight without carrying live prices or day-one values back", async () => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-12-31T22:59:58Z"));
  const sites = ["Innenstadt", "West"].map((id) => ({ id, name: id, area: "100", counts: {} }));
  const metrics = [
    {
      id: "strom",
      label: "Strom",
      unit: "kWh",
      basis: { key: "area", label: "m²" },
      carryFrom: "2027-01",
    },
  ];
  const settings = { sites, metrics, prices: { strom: { standard: "0,39", branches: {} } } };
  const rows = sites.flatMap(({ id }, index) =>
    [0, index ? 100 : 200].map((value, j) => ({
      id: id + j,
      branch_id: id,
      value,
      unit: "kWh",
      recorded_at: "2026-12-" + (j ? "31" : "01") + "T06:00:00Z",
      reading_type: "strom",
      material_id: null,
    })),
  );
  loadComparisonSettings.mockResolvedValue({
    ...settings,
    earliest: "2026-12",
    currentMonth: "2026-12",
    closedMonths: {},
  });
  loadComparisonReadings.mockResolvedValue(rows);
  const Page = Route.options.component!;
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const page = render(
    <QueryClientProvider client={client}>
      <Page />
    </QueryClientProvider>,
  );
  const advance = (ms: number) =>
    act(async () => {
      await vi.advanceTimersByTimeAsync(ms);
    });
  await advance(100);
  await advance(100);
  const table = () => {
    const card = page.container.querySelector<HTMLDetailsElement>("#vergleich-Innenstadt")!;
    if (!card.open) fireEvent.click(card.querySelector("summary")!);
    return within(card).getByRole("table", { name: "Dezember 2026" });
  };
  expect(table()).toHaveTextContent("39,00 €");
  loadComparisonSettings.mockResolvedValue({
    ...settings,
    sites: sites.map((s, i) => ({ ...s, area: i ? "100" : "200" })),
    earliest: "2026-12",
    prices: { strom: { standard: "0,89", branches: {} } },
    currentMonth: "2027-01",
    closedMonths: { "2026-12": { settings, readings: rows } },
  });
  loadComparisonReadings.mockResolvedValue([
    ...rows,
    ...sites.map(({ id }, i) => ({
      id: id + "new",
      branch_id: id,
      value: i ? 110 : 300,
      unit: "kWh",
      recorded_at: "2026-12-31T23:00:00Z",
    })),
  ]);
  await advance(1800);
  await advance(100);
  await advance(100);
  await advance(100);
  expect(page.container.querySelector("#vergleich-Innenstadt")).toHaveTextContent("Januar 2027");
  expect(table()).toHaveTextContent("39,00 €");
  expect(table()).toHaveTextContent("2,00 kWh pro m²");
  expect(table()).not.toHaveTextContent("01.01.2027");
  client.clear();
});

it.each(["Strom", "Wasser"])(
  "opens %s in the latest month with regions unless a month was selected explicitly",
  async (label) => {
    vi.stubGlobal(
      "ResizeObserver",
      class {
        observe() {}
        unobserve() {}
        disconnect() {}
      },
    );
    HTMLElement.prototype.scrollIntoView ??= () => {};
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-15T08:00:00Z"));
    const sites = ["Innenstadt", "West"].map((id) => ({
      id,
      name: id,
      area: "100",
      counts: { seats: "20" },
    }));
    const settings = {
      sites,
      metrics: [
        { id: "strom", label: "Strom", unit: "kWh", basis: { key: "area", label: "m²" } },
        {
          id: "wasser",
          label: "Wasser",
          unit: "Liter",
          basis: { key: "seats", label: "Sitzplatz" },
        },
      ],
      regions: sites.map((site, i) => ({ name: "Harz " + (i + 1), sites: [site] })),
    };
    loadComparisonSettings.mockResolvedValue({
      ...settings,
      earliest: "2026-11",
      currentMonth: "2026-12",
      closedMonths: { "2026-11": { settings: { ...settings, regions: [] }, readings: [] } },
    });
    loadComparisonReadings.mockResolvedValue([]);
    const Page = Route.options.component!;
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const page = render(
      <QueryClientProvider client={client}>
        <Page />
      </QueryClientProvider>,
    );
    const advance = () =>
      act(async () => {
        await vi.advanceTimersByTimeAsync(100);
      });
    const choose = (label: string, option: RegExp) => {
      fireEvent.keyDown(page.getByRole("combobox", { name: label }), { key: "Enter" });
      fireEvent.click(page.getByRole("option", { name: option }));
    };
    await advance();
    fireEvent.click(page.getByRole("button", { name: label }));
    await advance();
    choose("Alle Regionen", /Alle Regionen/);
    await advance();
    expect(page.getByRole("combobox", { name: "Monat" })).toHaveTextContent("Dezember");
    expect(page.getByRole("button", { name: /Harz 1/ })).toBeVisible();
    choose("Monat", /November/);
    expect(page.getByText("In diesem Monat sind keine Regionen hinterlegt.")).toBeVisible();
    fireEvent.click(page.getByRole("button", { name: "Alle Standorte" }));
    expect(page.getByRole("combobox", { name: "Monat" })).toHaveTextContent("Alle Monate");
    choose("Monat", /November/);
    choose("Alle Regionen", /Alle Regionen/);
    expect(page.getByRole("combobox", { name: "Monat" })).toHaveTextContent("November");
    client.clear();
  },
);
