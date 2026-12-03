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
    useRouteContext: () => ({ access: { userId: "u", companyId: "c", companyName: "Test" } }),
  }),
  Link: ({ children }: { children: ReactNode }) => children,
}));
import { Route } from "@/routes/uebersichten";

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

it("updates the open comparison and its open details after a remote correction without interaction", async () => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-12-03T08:00:00Z"));
  const sites = [
    { id: "a", name: "A", area: "100", counts: {} },
    { id: "b", name: "B", area: "100", counts: {} },
    { id: "c", name: "C", area: "200", counts: {} },
  ];
  loadComparisonSettings.mockResolvedValue({
    sites,
    earliest: "2026-11",
    metrics: [{ id: "strom", label: "Strom", unit: "kWh", basis: { key: "area", label: "m²" } }],
  });
  let consumption = 1400;
  loadComparisonReadings.mockImplementation(async (_company, month) =>
    month !== "2026-11"
      ? []
      : sites.flatMap((s, i) =>
          [0, [1000, consumption, 1600][i]!, 2000].map((value, k) => ({
            id: s.id + k,
            branch_id: s.id,
            value,
            unit: "kWh",
            recorded_at: ["2026-11-05T08:00:00Z", "2026-11-26T08:00:00Z", "2026-12-01T08:00:00Z"][
              k
            ]!,
          })),
        ),
  );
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
  expect(within(b).getByText("+40 %", { normalizer: (t) => t.replace(/\s/g, " ") })).toBeTruthy();
  expect(within(b).getByText("Ø je Messzeitraum: 1.400 kWh")).toHaveAttribute(
    "title",
    "(1.400) ÷ 1 = 1.400 kWh",
  );
  fireEvent.click(b.querySelector("summary")!);
  expect(b.open).toBe(true);
  fireEvent.click(within(b).getByText("Ablesungen & Rechenweg"));
  expect(b.querySelector(".site-history-method")?.textContent).not.toContain("(1.400) ÷ 1");
  const table = within(b).getByRole("table", { name: "November 2026" });
  const december = within(b).getByRole("table", { name: "Dezember 2026" });
  expect(within(b).getByText("05.11.–26.11.")).toBeTruthy();
  expect(within(b).getByTitle("1.400 kWh − 0 kWh = 1.400 kWh")).toBeTruthy();
  expect(within(table).getByText("05.11.2026")).toBeTruthy();
  expect(within(table).queryByText("01.12.2026")).toBeNull();
  expect(within(december).getByText("01.12.2026")).toBeTruthy();
  expect(
    within(table)
      .getAllByRole("columnheader")
      .map((th) => th.textContent),
  ).toEqual([
    "Datum",
    "Uhrzeit",
    "Stand",
    "Einheit",
    "Verbrauch zur letzten Ablesung",
    "Filialschnitt",
  ]);
  expect(within(table).getByText("1.400 kWh")).toBeTruthy();
  expect(within(table).getByText("10 kWh/m²")).toBeTruthy();
  consumption = 800;
  await act(async () => {
    await vi.advanceTimersByTimeAsync(15_100);
  });
  const a = document.querySelector<HTMLDetailsElement>('details[aria-label="A"]')!;
  expect(within(a).getByText("+17,6 %", { normalizer: (t) => t.replace(/\s/g, " ") })).toBeTruthy();
  expect(within(b).getByText("Ø je Messzeitraum: 800 kWh")).toHaveAttribute(
    "title",
    "(800) ÷ 1 = 800 kWh",
  );
  expect(within(b).getByTitle("800 kWh − 0 kWh = 800 kWh")).toBeTruthy();
  expect(b.open).toBe(true);
  expect(within(table).getByText("800 kWh")).toBeTruthy();
  expect(within(table).getByText("8,5 kWh/m²")).toBeTruthy();
  expect(loadComparisonReadings.mock.calls.length).toBeGreaterThan(1);
  client.clear();
});
