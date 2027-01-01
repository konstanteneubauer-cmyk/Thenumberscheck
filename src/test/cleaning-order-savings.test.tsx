import { afterEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { cleaningOrderReport } from "@/lib/cleaning-orders";
import { CleaningSavings } from "@/components/cleaning-savings";
import { SavingsView } from "@/routes/sparpotential";
import { loadComparisonSettings } from "@/lib/site-comparison-data";
import type { Estimate, Job } from "@/lib/jobs";

const { useJobs, loadSettings, loadRange } = vi.hoisted(() => ({
  useJobs: vi.fn(),
  loadSettings: vi.fn(),
  loadRange: vi.fn(),
}));
vi.mock("@/hooks/use-jobs", () => ({ useJobs }));
vi.mock("@/lib/site-comparison-data", () => ({
  loadComparisonSettings: loadSettings,
  loadReadingRange: loadRange,
}));
vi.mock("@/lib/staff-capacity-data", () => ({
  staffCapacityData: async () => ({
    companyId: "demo",
    month: "2027-01",
    nationalHolidays: [],
    values: [],
  }),
}));
vi.mock("@/hooks/use-history-month", () => ({ useBerlinDay: () => "2027-01-15" }));
vi.mock("@/hooks/use-reading-refresh", () => ({ useReadingRefresh: () => {} }));
vi.mock("@/components/app-shell", () => ({
  AppShell: ({ children }: { children: ReactNode }) => children,
}));
vi.mock("@/components/sign-out-button", () => ({ SignOutButton: () => null }));
vi.mock("@/components/savings-measure-panel", () => ({ SavingsMeasurePanel: () => null }));
vi.mock("@tanstack/react-router", () => ({
  createFileRoute: () => (options: unknown) => ({ options }),
  Link: ({ children }: { children: ReactNode }) => <a>{children}</a>,
}));
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});
const jan = "2027-01";
const settings = {
  cleaning: true,
  sites: [],
  metrics: [],
  readingPlan: { materials: [] },
  earliest: null,
  currentMonth: jan,
  closedMonths: {},
} as unknown as Awaited<ReturnType<typeof loadComparisonSettings>>;
const estimate: Estimate = {
  revenue: 100,
  labor: [{ employeeId: "a", name: "Person A", hours: 2, rate: 24.5 }],
  expenses: [
    { kind: "material", name: "Reiniger", quantity: 2, price: 5 },
    { kind: "travel", name: "Fahrt", quantity: 1, price: 7 },
  ],
};
const visit: Job = {
  id: "visit",
  date: "2027-01-05",
  site: "Praxis",
  task: "Reinigung",
  version: 1,
  plan: estimate,
  actual: null,
  series: {
    version: 1,
    id: "version1",
    orderId: "order",
    start: "2027-01-01",
    end: null,
    weekMask: 1,
  },
};
const jobs: Job[] = [
  visit,
  {
    ...visit,
    id: "v2",
    date: "2027-01-12",
    series: { ...visit.series!, id: "version2" },
    plan: { ...estimate, revenue: 0 },
    actual: {
      ...estimate,
      revenue: 0,
      expenses: [{ kind: "material", name: "Reiniger", quantity: 3, price: 5 }],
    },
  },
];

it("counts the booked monthly fee once and every visit at its stored prices, using actuals when present", () => {
  const r = cleaningOrderReport(jobs);
  expect(r).toMatchObject({
    revenue: 100,
    personnel: 98,
    material: 25,
    extra: 7,
    contribution: -30,
    actualCount: 1,
    visits: 2,
  });
  expect(r.rows).toHaveLength(1);
  expect(r.rows[0]).toMatchObject({ materialOverPlan: 5, id: "order" });
  expect(
    cleaningOrderReport([
      visit,
      { ...visit, id: "separate", series: { ...visit.series!, id: "other", orderId: "other" } },
    ]).rows,
  ).toHaveLength(2);
});

function show(node: ReactNode) {
  return render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      {node}
    </QueryClientProvider>,
  );
}
it("uses the cleaning overview without a warehouse and shows real material variance separately from a loss", async () => {
  loadSettings.mockResolvedValue(settings);
  useJobs.mockReturnValue({ data: { employees: [], jobs } });
  show(<SavingsView access={{ companyId: "demo", companyName: "Firma", userId: "user" }} />);
  const heading = await screen.findByText("Welche Aufträge tragen sich?");
  expect(heading.closest("details")).toHaveAttribute("open");
  expect(screen.queryByText("Gesamtes Sparpotential · Alle Standorte")).toBeNull();
  const table = screen.getByRole("table", { name: "Erlöse und Kosten je Auftrag" });
  expect(within(table).getByText("Alle Aufträge").closest("tr")).toHaveTextContent(
    /100,00.*98,00.*25,00.*7,00.*-30,00/,
  );
  const priority = screen.getByText("Was zuerst prüfen?");
  expect(priority.closest("details")).not.toHaveAttribute("open");
  fireEvent.click(priority);
  expect(within(priority.closest("section")!).getByText(/\+5,00/)).toBeVisible();
  expect(screen.getByRole("button", { name: /Auslastung der Mitarbeitenden/ })).toHaveAttribute(
    "aria-expanded",
    "false",
  );
  expect(loadRange).not.toHaveBeenCalled();
});
it("does not fetch jobs or display their amounts in a company view without financial access", () => {
  show(
    <CleaningSavings
      settings={settings}
      company="demo"
      user="user"
      current={jan}
      canReadJobs={false}
      readOnly
    />,
  );
  expect(useJobs).not.toHaveBeenCalled();
  expect(screen.queryByText("Welche Aufträge tragen sich?")).toBeNull();
});
