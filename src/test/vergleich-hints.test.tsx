import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { ComponentType, ReactNode } from "react";
import { afterEach, expect, it, vi } from "vitest";
import type { ComparisonMetric, Sample } from "@/lib/site-comparison";
import { Route } from "@/routes/uebersichten";

const { settings, readings, search } = vi.hoisted(() => ({
  settings: vi.fn(),
  readings: vi.fn(),
  search: vi.fn(),
}));
vi.mock("@/lib/site-comparison-data", () => ({
  loadComparisonSettings: settings,
  loadComparisonReadings: readings,
}));
vi.mock("@/components/app-shell", () => ({
  AppShell: ({ children }: { children: ReactNode }) => children,
}));
vi.mock("@/components/sign-out-button", () => ({ SignOutButton: () => null }));
vi.mock("@tanstack/react-router", () => ({
  createFileRoute: () => (options: { component: ComponentType }) => ({
    options,
    useSearch: search,
    useRouteContext: () => ({ access: { userId: "u", companyId: "c", companyName: "Test" } }),
  }),
  Link: ({ children }: { children: ReactNode }) => children,
}));

const sites = ["Innenstadt", "Nord", "West"].map((id) => ({
  id,
  name: id,
  area: "100",
  counts: { seats: "250" },
}));
const seats = { key: "seats", label: "Sitzplatz" };
const meter = (id: string, unit: string, basis = seats) => ({ id, unit, label: id, basis });

async function history(metric: ComparisonMetric, series: number[][]) {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-12-22T12:00:00Z"));
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  const utility = metric.id === "strom" || metric.id === "wasser";
  search.mockReturnValue({
    monat: "2026-12",
    ...(utility ? { bereich: metric.id } : { artikel: metric.id }),
  });
  settings.mockResolvedValue({
    sites: sites.slice(0, series.length),
    prices: { wasser: { standard: "2,00", branches: {} } },
    earliest: "2026-12",
    metrics: [metric],
  });
  const entries: Sample[] = series.flatMap((values, i) =>
    values.map((value, j) => ({
      id: i + "-" + j,
      branch_id: sites[i]!.id,
      value,
      unit: metric.id === "wasser" ? "m³" : metric.unit,
      recorded_at:
        "2026-12-" +
        String(1 + j * 4).padStart(2, "0") +
        (j === 4 ? "T18:00" : "T06:00") +
        ":00+01:00",
    })),
  );
  readings.mockResolvedValue(entries);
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
  return document.querySelector<HTMLDetailsElement>(".site-history-card")!;
}

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it("uses m³ throughout, preserving small water quantities in the cost and percentage calculations", async () => {
  const card = await history(meter("wasser", "Liter"), [
    [0, 0.006],
    [0, 0.001],
    [0, 0.004],
  ]);
  fireEvent.click(card.querySelector("summary")!);
  const cost = card.querySelector(".monthly-cost-trigger")!;
  fireEvent.focus(cost);
  expect(screen.getByRole("tooltip")).toHaveTextContent("0,006 m³ − 0,001 m³ ≈ 0,005 m³");
  expect(screen.getByRole("tooltip")).toHaveTextContent("0,005 m³ × 2,00 €/m³ ≈ 0,01 €");
  fireEvent.blur(cost);
  fireEvent.focus(card.querySelector(".monthly-excess > div:last-child strong")!);
  expect(screen.getByRole("tooltip")).toHaveTextContent("0,000024 ÷ 0,000004 × 100 % − 100 %");
  expect(screen.getByRole("tooltip")).toHaveTextContent("500 % mehr pro Sitzplatz");
});

it("does not round a percentage index before subtracting 100 percent", async () => {
  const card = await history(meter("strom", "kWh", { key: "area", label: "m²" }), [
    [0, 1875],
    [0, 2000],
    [0, 2125],
  ]);
  fireEvent.focus(card.querySelector(".site-history-months strong")!);
  expect(screen.getByRole("tooltip")).toHaveTextContent("93,75 % − 100 % ≈ -6,3 %");
});

it("uses fractional days and never displays a zero denominator for a small stock decline", async () => {
  const card = await history(meter("soap", "kg"), [
    [10, 9.99609375, 9.9921875, 9.98828125, 6.98828125],
  ]);
  fireEvent.focus(card.querySelector(".site-history-months strong")!);
  expect(screen.getByRole("tooltip")).toHaveTextContent("Rückgang in 4,5 Tagen");
  expect(screen.getByRole("tooltip")).toHaveTextContent("9,98828125 kg − 6,98828125 kg = 3 kg");
  expect(screen.getByRole("tooltip")).toHaveTextContent(
    "(3 − 0,00439453125) ÷ 0,00439453125 × 100 % ≈ 68.166,7 %",
  );
});
