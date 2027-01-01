import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import type { ComponentType, ReactNode } from "react";
import { afterEach, expect, it, vi } from "vitest";
import { DashboardPriorities } from "@/components/dashboard-priorities";
import { Route } from "@/routes/sparpotential";

const { loadComparisonSettings, loadReadingRange } = vi.hoisted(() => ({
  loadComparisonSettings: vi.fn(),
  loadReadingRange: vi.fn(),
}));
vi.mock("@/lib/site-comparison-data", () => ({ loadComparisonSettings, loadReadingRange }));
vi.mock("@/lib/reading-changes", () => ({ listenForReadingChanges: () => undefined }));
vi.mock("@/lib/latest-stock", () => ({ latestStock: async () => new Map() }));
vi.mock("@/components/app-shell", () => ({
  AppShell: ({ children }: { children: ReactNode }) => children,
}));
vi.mock("@/components/sign-out-button", () => ({ SignOutButton: () => null }));
vi.mock("@/components/stock-advice-panel", () => ({ StockAdvicePanel: () => null }));
vi.mock("@/components/savings-measure-panel", () => ({ SavingsMeasurePanel: () => null }));
vi.mock("@tanstack/react-router", () => ({
  createFileRoute: () => (options: { component: ComponentType }) => ({
    options,
    useRouteContext: () => ({ access: { userId: "u", companyId: "c", companyName: "Test" } }),
  }),
  Link: ({ children }: { children: ReactNode }) => <a>{children}</a>,
}));

const basis = { key: "area", label: "m²" };
const power = { id: "strom", label: "Strom", unit: "kWh", basis };
const water = { id: "wasser", label: "Wasser", unit: "Liter", basis };
const soap = {
  id: "soap",
  label: "Handseife",
  unit: "Flaschen",
  tariff: { standard: "3", branches: { a: "5" } },
  basis,
};
const sites = ["a", "b"].map((id) => ({
  id,
  name: id === "a" ? "Innenstadt" : "Nord",
  area: "100",
  counts: {},
}));
const old = {
  sites,
  metrics: [power, water, soap],
  prices: { strom: { standard: "0,24", branches: {} } },
  readingPlan: { weekday: 1, strom: true, wasser: true, materials: [soap] },
  regions: [],
  earliest: "2026-11",
};
const readings = sites.flatMap(({ id }) =>
  ["01", "30"].flatMap((day) =>
    [power, soap].map((item) => ({
      id: item.id + day + id,
      branch_id: id,
      material_id: item === soap ? soap.id : null,
      reading_type: item === soap ? "betriebsmittel" : item.id,
      unit: item.unit,
      recorded_at: "2026-11-" + day + "T06:00:00+01:00",
      value:
        item === power
          ? day === "01"
            ? 0
            : id === "a"
              ? 2000
              : 1000
          : day === "01"
            ? 10
            : id === "a"
              ? 6
              : 8,
    })),
  ),
);
const current = {
  ...old,
  sites: sites.map((s) => (s.id === "a" ? { ...s, area: "200" } : s)),
  metrics: [power, water, { ...soap, unit: "Kisten", tariff: { standard: "20", branches: {} } }],
  readingPlan: { ...old.readingPlan, materials: [] },
  prices: { strom: { standard: "0,39", branches: {} } },
  currentMonth: "2026-12",
  closedMonths: { "2026-11": { settings: old, readings } },
};

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.resetAllMocks();
});

async function advance(ms: number) {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
}

async function show(component: ReactNode, beforeMidnight = false) {
  vi.useFakeTimers();
  vi.setSystemTime(new Date(beforeMidnight ? "2026-11-30T22:59:59Z" : "2026-12-02T09:00:00Z"));
  if (beforeMidnight) {
    loadComparisonSettings.mockResolvedValueOnce(old);
    loadReadingRange.mockResolvedValueOnce(readings);
  }
  loadComparisonSettings.mockResolvedValue(current);
  loadReadingRange.mockResolvedValue([]);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(<QueryClientProvider client={client}>{component}</QueryClientProvider>);
  await advance(100);
  await advance(100);
}

it("keeps closed meter and purchase amounts on the dashboard after a unit change and deactivation", async () => {
  await show(<DashboardPriorities companyId="c" companyName="Test" userId="u" />);
  const list = screen.getByRole("list", { name: /Prüfreihenfolge für Innenstadt/ });
  const tasks = within(list).getAllByRole("listitem");
  expect(tasks[0]).toHaveTextContent("240,00 €");
  expect(tasks[0]).toHaveTextContent("November 2026");
  expect(tasks[1]).toHaveTextContent("Handseife · Verbrauch prüfen");
  expect(tasks[1]).toHaveTextContent("10,00 €");
  expect(tasks[2]).toHaveTextContent("Handseife günstiger einkaufen");
  expect(tasks[2]).toHaveTextContent("4,00 €");
  expect(tasks[2]).toHaveTextContent("2,00 € je Flasche");
  expect(screen.getByText("November 2026 · 2,00 € je Flasche möglich")).toBeVisible();
});

it("reloads the month archive at Berlin midnight and keeps the original site, units and price hints", async () => {
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  const Page = Route.options.component!;
  await show(<Page />, true);
  expect(screen.getByRole("heading", { name: /Strom · Innenstadt/ })).toBeVisible();
  await advance(900);
  await advance(100);
  await advance(100);
  expect(loadComparisonSettings).toHaveBeenCalledTimes(2);
  const panel = screen.getByRole("heading", { name: /Strom · Innenstadt/ }).closest("section")!;
  fireEvent.click(panel.querySelector("summary")!);
  expect(panel).toHaveTextContent("bei 100 m²");
  expect(panel).toHaveTextContent("bei 0,24 €/kWh");
  expect(panel).toHaveTextContent("240,00 €");
  fireEvent.change(screen.getByLabelText("Betriebsmittel"), { target: { value: "soap" } });
  const article = screen
    .getByRole("heading", { name: /Handseife · Innenstadt/ })
    .closest("section")!;
  fireEvent.click(article.querySelector("summary")!);
  expect(article).toHaveTextContent("November 2026");
  expect(article).toHaveTextContent("6 Flaschen zu je 5,00 €");
  expect(article).not.toHaveTextContent(/deaktiviert|Kisten/);
  fireEvent.focus(article.querySelector(".sp-value")!);
  expect(screen.getByRole("tooltip")).toHaveTextContent("6 Flaschen × 5,00 € je Flasche");
  fireEvent.blur(article.querySelector(".sp-value")!);

  document.getElementById("sp-detail")!.scrollIntoView = vi.fn();
  fireEvent.click(screen.getByRole("button", { name: "Dezember 2026" }));
  const live = screen.getByRole("heading", { name: /Handseife · Innenstadt/ }).closest("section")!;
  expect(live.querySelector("details")).toHaveAttribute("open");
  expect(live).toHaveTextContent("Preis je Kiste");
  expect(live).toHaveTextContent("20,00 €");
  expect(live).toHaveTextContent("Dieser Artikel ist deaktiviert");
  fireEvent.click(screen.getByRole("button", { name: "November 2026" }));
  const previous = screen
    .getByRole("heading", { name: /Handseife · Innenstadt/ })
    .closest("section")!;
  expect(previous).toHaveTextContent("Preis je Flasche");
  expect(previous).toHaveTextContent("6 Flaschen zu je 5,00 €");
  expect(previous).not.toHaveTextContent(/deaktiviert|Kisten/);
});

it("opens only the overview on each visit and keeps the two electricity sections independent", async () => {
  const Page = Route.options.component!;
  await show(<Page />);
  const headers = () => ({
    overview: screen.getByText("Gesamtes Sparpotential · Alle Standorte"),
    comparison: screen.getByText("Strom · Innenstadt"),
    tariff: screen.getByText("Stromtarif prüfen"),
  });
  const panels = Array.from(document.querySelectorAll("details.sp-disclosure"));
  expect(panels).toHaveLength(4);
  const { overview, comparison, tariff } = headers();
  expect(panels.filter((panel) => panel.hasAttribute("open"))).toEqual([
    overview.closest("details"),
  ]);
  expect(screen.getByRole("button", { name: /Auslastung der Mitarbeitenden/ }))
    .toHaveAttribute("aria-expanded", "false");
  fireEvent.click(overview);
  expect(overview.closest("details")).not.toHaveAttribute("open");
  fireEvent.click(screen.getByRole("button", { name: "Wasser" }));
  expect(overview.closest("details")).not.toHaveAttribute("open");
  fireEvent.click(screen.getByRole("button", { name: "Strom" }));
  fireEvent.click(comparison);
  expect(comparison.closest("details")).toHaveAttribute("open");
  expect(tariff.closest("details")).not.toHaveAttribute("open");
  fireEvent.click(tariff);
  const usage = screen.getByLabelText("Jahresverbrauch (kWh)");
  fireEvent.change(usage, { target: { value: "42000" } });
  fireEvent.click(tariff);
  expect(usage).not.toBeVisible();
  expect(comparison.closest("details")).toHaveAttribute("open");
  fireEvent.click(tariff);
  expect(usage).toBeVisible();
  expect(usage).toHaveValue("42000");
  cleanup();
  await show(<Page />);
  expect(headers().overview.closest("details")).toHaveAttribute("open");
  expect(headers().comparison.closest("details")).not.toHaveAttribute("open");
  expect(headers().tariff.closest("details")).not.toHaveAttribute("open");
});
