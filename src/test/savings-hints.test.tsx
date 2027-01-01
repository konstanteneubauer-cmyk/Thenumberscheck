import { renderOpenSavingsPanel } from "./render-open-savings-panel";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { MaterialSavings } from "@/components/material-savings";
import { SavingsMeter } from "@/components/savings-meter";
import { SavingsTotal } from "@/components/savings-total";
import { SavingsMeasurePanel } from "@/components/savings-measure-panel";
import { StockAdvicePanel } from "@/components/stock-advice-panel";
import { money, savingsReports, type SavingsReading } from "@/lib/savings-overview";
import { suggestBundles } from "@/lib/savings-measures";
import { operand, unitPrice } from "@/lib/calculation-format";

const { query } = vi.hoisted(() => ({ query: vi.fn() }));
vi.mock("@tanstack/react-query", () => ({ useQuery: query }));
vi.mock("@/lib/savings-measure-data", () => ({ loadMeasures: vi.fn() }));
vi.mock("@/integrations/supabase/client", () => ({ supabase: {} }));
vi.mock("@tanstack/react-router", () => ({
  Link: ({ children }: { children: ReactNode }) => <a>{children}</a>,
}));

beforeEach(() => {
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

const month = "2026-11";
const sites = ["Innenstadt", "Nord"].map((id) => ({
  id,
  name: id,
  area: "100",
  counts: { seats: "20" },
}));
const basis = { key: "seats", label: "Sitzplatz" };
const power = { id: "strom", label: "Strom", unit: "kWh", basis: { key: "area", label: "m²" } };
const water = { id: "wasser", label: "Wasser", unit: "Liter", basis };
const soap = {
  id: "soap",
  label: "Handseife",
  unit: "Flaschen",
  basis,
  tariff: { standard: "0,055", branches: { Innenstadt: "0,075" } },
};
const settings = {
  sites,
  metrics: [power, water, soap],
  prices: { strom: { standard: "0,39", branches: {} }, wasser: { standard: "2", branches: {} } },
};
function series(
  type: string,
  start: number[],
  end: number[],
  endTime = "30T06:00",
): SavingsReading[] {
  return sites.flatMap(({ id }, i) =>
    [start[i]!, end[i]!].map((value, k) => ({
      id: type + id + k,
      branch_id: id,
      unit: type === "wasser" ? "m³" : type === "strom" ? "kWh" : "Flaschen",
      reading_type: type === "soap" ? "betriebsmittel" : type,
      material_id: type === "soap" ? "soap" : null,
      recorded_at: month + "-" + (k ? endTime : "01T06:00") + ":00+01:00",
      value,
    })),
  );
}
function reports(points: SavingsReading[]) {
  return savingsReports(settings, points, [month, "2026-12"], "2026-12-15");
}
function hint(index: number) {
  const element = document.querySelectorAll(".sp-value")[index]!;
  fireEvent.focus(element);
  const text = screen.getByRole("tooltip").textContent!.replace(/\s+/g, " ");
  fireEvent.blur(element);
  return text;
}

it("keeps unit prices precise, including the price advantage on remaining stock", () => {
  const report = reports(series("soap", [13, 11], [3, 5]))[0]!.materials[0]!;
  renderOpenSavingsPanel(<MaterialSavings report={report} siteId="Innenstadt" month={month} />);
  expect(hint(0)).toContain("3 Flaschen × 0,075 € je Flasche");
  expect(hint(0)).toContain("0,23 €");
  expect(hint(2)).toContain("0,075 € − Nord 0,055 €");
  const calculation = hint(3);
  expect(calculation).toContain("(10 Flaschen − 6 Flaschen) × 0,075 € je Flasche ≈ 0,30 €");
  expect(calculation).toContain("6 Flaschen × 0,02 € ≈ 0,12 €");
  expect(calculation).toContain("0,42 € × 12 Monate");
  expect(hint(4)).toContain("0,075 € − 0,055 €");
});

it("uses the actual elapsed time and German decimals for stock reach", () => {
  const report = reports(series("soap", [13, 11], [3, 5], "05T18:00"))[0]!.materials[0]!;
  renderOpenSavingsPanel(<MaterialSavings report={report} siteId="Innenstadt" month={month} />);
  expect(hint(1)).toContain("3 Flaschen ÷ 10 Flaschen × 4,5 Tage");
});

it.each([
  ["0,015", "0,010", 0.02, 0],
  ["0,014", "0,010", 0.01, 0.01],
] as const)("rounds combined use and price savings once at %s €", (own, best, usage, purchase) => {
  const article = { ...soap, tariff: { standard: best, branches: { Innenstadt: own } } };
  const [data] = savingsReports(
    { ...settings, metrics: [power, water, article] },
    series("soap", [10, 10], [8, 9]),
    [month],
    "2026-12-15",
  );
  const report = data!.materials[0]!;
  expect(report.rows[0]).toMatchObject({ consumption: usage, purchase, saving: 0.02 });
  expect(data!.total).toBe(0.02);
  renderOpenSavingsPanel(<MaterialSavings report={report} siteId="Innenstadt" month={month} />);
  const formula = hint(3);
  expect(formula).toContain("Erst die Summe wird auf Cent gerundet.");
  expect(formula).toContain(`${own} € + ${own === "0,015" ? "0,005" : "0,004"} € ≈ 0,02 €`);
  expect(formula).toContain("0,02 € × 12 Monate");
});

it("uses the latest count for reach when pricing an earlier shared interval", () => {
  const points = series("soap", [20, 20], [10, 15], "08T06:00");
  points.push({
    ...points[1]!,
    id: "extra",
    recorded_at: "2026-11-15T06:00:00+01:00",
    value: 8,
  });
  const report = reports(points)[0]!.materials[0]!;
  expect(report.rows[0]).toMatchObject({ amount: 10, reachAmount: 12, days: 14 });
  expect(report.rows[0]!.reach).toBeCloseTo((8 * 14) / 12);
  const view = renderOpenSavingsPanel(<MaterialSavings report={report} siteId="Innenstadt" month={month} />);
  expect(view.container).toHaveTextContent("Vergleich vom 01.11.2026 bis 08.11.2026.");
  expect(hint(1)).toContain("8 Flaschen ÷ 12 Flaschen × 14 Tage");
  expect(hint(3)).toContain("(10 Flaschen − 5 Flaschen)");
});

it("keeps the conversion to litres separate from the tariff per cubic metre", () => {
  const data = reports(series("wasser", [0, 0], [0.006, 0.001]))[0]!.wasser;
  renderOpenSavingsPanel(<SavingsMeter report={data} siteId="Innenstadt" month={month} details={[]} />);
  const cost = hint(3);
  expect(cost).toContain("0,006 m³ − 0,001 m³ ≈ 0,005 m³ ≈ 5 Liter");
  expect(cost).toContain("0,005 m³ × 2 €/m³");
  expect(cost).toContain("0,01 €");
  expect(hint(4)).toContain("Gesamtübersicht = Ø der Monate mit berechenbarem Betrag × 12.");
});

function total(data: ReturnType<typeof reports>) {
  renderOpenSavingsPanel(<SavingsTotal reports={data} options={[]} onRange={() => {}} onMonth={() => {}} />);
}

it("lets users toggle the total calculation without hovering", () => {
  total(reports(series("strom", [0, 0], [200, 100])));
  const amount = document.querySelector(".sp-total > div:nth-child(4) .sp-value")!;
  fireEvent.click(amount);
  expect(screen.getByRole("tooltip")).toHaveTextContent("Gesamt für 2 Monate");
  fireEvent.click(amount);
  expect(screen.queryByRole("tooltip")).toBeNull();
  fireEvent.keyDown(amount, { key: "Enter" });
  expect(screen.getByRole("tooltip")).toHaveTextContent("39,00 €");
  fireEvent.keyDown(amount, { key: "Escape" });
  expect(screen.queryByRole("tooltip")).toBeNull();
});

it("projects the four displayed amounts despite gaps in individual measurements", () => {
  const months = ["2026-09", "2026-10", "2026-11", "2026-12"];
  const amounts = [
    [67.04, 7.27, 35.13],
    [212.07, 24.29, 0],
    [387.42, 27.26, 17.99],
    [25.68, 129.89, 15.92],
  ];
  const data = savingsReports(settings, [], months, "2026-12-15").map((report, i) => ({
    ...report,
    values: amounts[i]!,
    total: [109.44, 236.36, 432.67, 171.49][i]!,
  }));
  total(data);
  const annual = document.querySelector(".sp-total > div:last-child .sp-value")!;
  expect(annual).toHaveTextContent("2.849,88 €");
  fireEvent.focus(annual);
  const formula = screen.getByRole("tooltip");
  expect(formula).toHaveTextContent("September bis Dezember 2026");
  expect(formula).toHaveTextContent("692,21 €");
  expect(formula).toHaveTextContent("188,71 €");
  expect(formula).toHaveTextContent("69,04 €");
  expect(formula).toHaveTextContent("949,96 € ÷ 4 × 12");
  expect(formula).toHaveTextContent("2.849,88 €");
});

it("waits for the first calendar month to close even when an amount is already available", () => {
  const points = series("strom", [0, 0], [200, 100], "14T06:00");
  const reportOn = (day: string) => savingsReports(settings, points, [month], day);
  const view = (day: string) => (
    <SavingsTotal reports={reportOn(day)} options={[]} onRange={() => {}} onMonth={() => {}} />
  );
  const { rerender } = renderOpenSavingsPanel(view("2026-11-30"));
  const annual = () => document.querySelector(".sp-total > div:last-child .sp-value")!;
  expect(document.querySelector(".sp-total > div:nth-child(4) .sp-value")).toHaveTextContent(
    "39,00 €",
  );
  expect(annual()).toHaveTextContent("–");
  rerender(view("2026-12-01"));
  expect(annual()).toHaveTextContent("468,00 €");
  fireEvent.focus(annual());
  expect(screen.getByRole("tooltip")).toHaveTextContent("39,00 € ÷ 1 × 12");
});

it("shows only the month used for the annual calculation", () => {
  total(reports(series("strom", [0, 0], [200, 100])));
  fireEvent.focus(document.querySelector(".sp-total > div:last-child .sp-value")!);
  const annual = screen.getByRole("tooltip");
  expect(annual).toHaveTextContent("November 2026");
  expect(annual).not.toHaveTextContent("Dezember");
  expect(annual).toHaveTextContent("39,00 € ÷ 1 × 12");
  expect(annual).toHaveTextContent("468,00 €");
});

it("adds the two largest items and the exact remainder without changing source order", () => {
  const data = reports(series("soap", [13, 11], [3, 5]));
  const report = data[0]!;
  const items = [1, 4, 50, 12].map((amount, i) => ({
    ...report.materials[0]!,
    metric: { ...soap, id: String(i), label: "Artikel " + i },
    total: amount,
  }));
  total([{ ...report, materials: items, values: [null, null, 67], total: 67 }]);
  fireEvent.click(document.querySelector(".sp-body tbody td:nth-child(4) button")!);
  const summary = screen.getByRole("dialog");
  expect(summary).toHaveTextContent(
    /Artikel 2\s*50,00 €\s*Artikel 3\s*12,00 €\s*Weitere Betriebsmittel\s*5,00 €/,
  );
  expect(summary).toHaveTextContent("67,00 €");
  expect(items.map((x) => x.total)).toEqual([1, 4, 50, 12]);
});

it("does not present a partial amount as the total when a tariff is missing", () => {
  const data = savingsReports(
    { ...settings, prices: { wasser: settings.prices.wasser } },
    [...series("strom", [0, 0], [200, 100]), ...series("wasser", [0, 0], [30, 10])],
    [month],
    "2026-12-15",
  );
  total(data);
  fireEvent.focus(document.querySelector(".sp-body tbody td:last-child .sp-value")!);
  expect(screen.getByRole("tooltip")).toHaveTextContent("Preis fehlt");
  expect(screen.getByRole("tooltip")).not.toHaveTextContent("40,00 €");
});

it("uses the actual stock price in the warehouse advice", () => {
  query.mockReturnValue({
    data: {
      rows: [
        {
          last: {
            site: "Nord",
            name: "Handseife",
            material: "soap",
            unit: "Flaschen",
            value: 100,
            recorded_at: "2026-12-02T09:00:00Z",
          },
          duration: 91,
          destinations: [],
        },
      ],
      names: new Map([["Nord", "Nord"]]),
    },
  });
  const plan = { ...settings, readingPlan: { materials: [soap] } };
  const view = render(<StockAdvicePanel companyId="test" settings={plan} />);
  const stock = hint(0);
  expect(stock).toContain("100 Flaschen × 0,055 € je Flasche");
  expect(stock).toContain("5,50 €");
  view.rerender(
    <StockAdvicePanel
      companyId="test"
      settings={{ ...settings, readingPlan: { materials: [{ ...soap, id: "other" }] } }}
    />,
  );
  expect(view.container).toBeEmptyDOMElement();
});

it("values old stock at the last count's branch tariff and switches at Berlin midnight", () => {
  const item = { ...soap, tariff: { standard: "3", branches: {} } };
  const previous = { ...soap, tariff: { standard: "5", branches: { Nord: "4" } } };
  const archived = {
    ...settings,
    metrics: [power, water, previous],
    readingPlan: { weekday: 1, strom: true, wasser: true, materials: [previous] },
    regions: [],
  };
  const plan = {
    ...settings,
    metrics: [power, water, item],
    readingPlan: { materials: [item] },
    currentMonth: "2026-12",
    closedMonths: { "2026-11": { settings: archived, readings: [] } },
  };
  const count = (recorded_at: string) =>
    query.mockReturnValue({
      data: {
        rows: [
          {
            last: {
              site: "Nord",
              name: "Handseife",
              material: "soap",
              unit: "Flaschen",
              value: 4,
              recorded_at,
            },
            duration: 91,
            destinations: [],
          },
        ],
        names: new Map([["Nord", "Nord"]]),
      },
    });
  count("2026-11-30T22:59:59Z");
  const view = render(<StockAdvicePanel companyId="test" settings={plan} />);
  expect(hint(0)).toContain("4 Flaschen × 4,00 € je Flasche");
  expect(view.container).toHaveTextContent("16,00 €");
  view.rerender(<StockAdvicePanel companyId="test" settings={{ ...plan, closedMonths: {} }} />);
  expect(view.container).not.toHaveTextContent("€");
  count("2026-11-30T23:00:00Z");
  view.rerender(<StockAdvicePanel companyId="test" settings={plan} />);
  expect(hint(0)).toContain("4 Flaschen × 3,00 € je Flasche");
  expect(view.container).toHaveTextContent("12,00 €");
});

it("does not multiply four-decimal prices for large purchases", () => {
  vi.setSystemTime(new Date("2026-12-16T08:00:00Z"));
  const purchase = {
    article: "Seife",
    supplier: "A",
    purchased_on: "2026-11-02",
    pack_count: 1,
    units_per_pack: 3000,
    base_unit: "Stück",
    price_total: 30,
    delivery_cost: 0,
    price_basis: "netto",
    vat_rate: 0,
    branch_id: "Nord",
    id: "a",
  };
  query.mockReturnValue({
    data: {
      sites,
      plans: [],
      quotes: [],
      purchases: [
        purchase,
        { ...purchase, branch_id: "Innenstadt", id: "b", price_total: 40 },
        { ...purchase, branch_id: "Innenstadt", id: "c", purchased_on: "2026-11-01" },
      ],
    },
  });
  const view = render(<SavingsMeasurePanel company="test" />);
  expect(hint(0)).toContain("(0,0133333333333 ÷ 0,01 − 1) × 100 %");
  const order = hint(1);
  expect(order).toContain("3.000 × (0,0133333333333 € − 0,01 €)");
  expect(order).toContain("10,00 €");
  view.rerender(<SavingsMeasurePanel company="test" articles={["  SEIFE "]} />);
  expect(view.container.querySelector(".sp-value")).toBeNull();
  view.rerender(
    <SavingsMeasurePanel company="test" articles={["Seife"]} activeArticles={["seife"]} />,
  );
  expect(hint(1)).toContain("10,00 €");
});

it.each([
  [1, 19],
  [6, 14],
])("excludes every order at the receiving site, distribution to B costs %i", (cost, saving) => {
  const order = {
    id: "1",
    branch_id: "a",
    article: "Papier",
    supplier: "Büro",
    quantity: 2,
    unit: "Packung",
    window_start: "2026-03-01",
    window_end: "2026-03-05",
    separate_shipping_cost: 10,
    distribution_cost: 4,
    status: "offen",
  };
  const quotes = [
    { supplier: "Büro", unit: "Packung", shared_shipping_cost: 10, max_quantity: 10 },
  ];
  const orders = [
    order,
    { ...order, id: "2" },
    { ...order, id: "3", branch_id: "b", distribution_cost: cost },
  ];
  expect(suggestBundles(orders, quotes)[0]).toMatchObject({ hub: "a", distribution: cost, saving });
});

it("rounds cent ties only at the result", () => {
  expect(money(2.5 * 1.99)).toBe(4.98);
  expect(money(3 * 0.075)).toBe(0.23);
  expect(money(4.97499)).toBe(4.97);
  expect(unitPrice(0.055)).toMatch(/0,055\s€/);
  expect(operand(0.00000005)).toBe("0,00000005");
});

it("does not imply the annual calculation includes a month missing between two periods", () => {
  const [full, empty] = reports(series("strom", [0, 0], [200, 100]));
  total([
    { ...full!, month: "2026-09" },
    { ...full!, month: "2026-10" },
    { ...empty!, month: "2026-11" },
    { ...full!, month: "2026-12" },
  ]);
  fireEvent.focus(document.querySelector(".sp-total > div:last-child .sp-value")!);
  const annual = screen.getByRole("tooltip");
  expect(annual).toHaveTextContent("September bis Oktober 2026, Dezember 2026");
  expect(annual).not.toHaveTextContent("November");
  expect(annual).toHaveTextContent("117,00 € ÷ 3 × 12");
});

it("retains a one-cent difference before scaling with the quantity", () => {
  const product = { ...soap, tariff: { standard: "9,98", branches: { Innenstadt: "9,99" } } };
  const data = savingsReports(
    { ...settings, metrics: [power, water, product] },
    series("soap", [102, 102], [2, 2]),
    [month],
    "2026-12-15",
  );
  const row = data[0]!.materials[0]!.rows[0]!;
  expect(row.delta).toBe(0.01);
  expect(row.purchase).toBe(1);
});

it("marks simultaneous conflicting stock counts and never prices either arbitrary value", () => {
  const points = series("soap", [30, 30], [0, 25]);
  const duplicate = { ...points[1]!, id: "another", value: 20 };
  for (const readings of [
    [...points, duplicate],
    [duplicate, ...points],
  ]) {
    const report = reports(readings)[0]!.materials[0]!;
    expect(report.rows[0]).toMatchObject({
      conflict: true,
      stock: undefined,
      amount: null,
      reach: null,
      saving: null,
    });
    const view = renderOpenSavingsPanel(<MaterialSavings report={report} siteId="Innenstadt" month={month} />);
    expect(view.container).not.toHaveTextContent("Kein Bestand erfasst");
    expect(view.container).not.toHaveTextContent("Zuerst prüfen");
    for (const index of [0, 1, 3]) expect(hint(index)).toContain("Widersprüchliche Zählungen");
    view.unmount();
  }
});

it("keeps historical prices but removes purchase advice for a retired material", () => {
  const report = reports(series("soap", [30, 30], [20, 25]))[0]!.materials[0]!;
  const view = renderOpenSavingsPanel(
    <MaterialSavings report={report} siteId="Innenstadt" month={month} active={false} />,
  );
  expect(view.container).toHaveTextContent("Dieser Artikel ist deaktiviert");
  expect(view.container).toHaveTextContent("0,075 €");
  expect(view.container).not.toHaveTextContent("Zuerst prüfen");
});

const liquid = {
  ...soap,
  unit: "Liter",
  tariff: { standard: "2,01", branches: {} },
  pastPrices: { Flaschen: { standard: "3,55", branches: {} } },
};

function liquidReport(points: SavingsReading[], locations = sites) {
  return savingsReports(
    { ...settings, sites: locations, metrics: [power, water, liquid] },
    points,
    [month],
    "2026-12-15",
  )[0]!.materials[0]!;
}

it("keeps historical stock and capital when another location already counts in litres", () => {
  const points = series("soap", [20, 2], [10, 0.5]).map((p) =>
    p.branch_id === "Nord" ? { ...p, unit: "Liter" } : p,
  );
  for (const data of [points, [...points].reverse()]) {
    const report = liquidReport(data);
    expect(report.rows[0]).toMatchObject({
      unit: "Flaschen",
      rate: 3.55,
      amount: 10,
      expected: null,
      purchase: null,
      best: undefined,
    });
    expect(report.rows[1]).toMatchObject({
      unit: "Liter",
      rate: 2.01,
      amount: 1.5,
      expected: null,
      purchase: null,
      best: undefined,
    });
    const view = renderOpenSavingsPanel(<MaterialSavings report={report} siteId="Innenstadt" month={month} />);
    expect(view.container).toHaveTextContent("35,50 €");
    expect(view.container).not.toHaveTextContent("Kein Bestand erfasst");
    expect(hint(0)).toContain("10 Flaschen × 3,55 €");
    expect(view.container).not.toHaveTextContent("2,01 €");
    view.rerender(<MaterialSavings report={report} siteId="Nord" month={month} />);
    expect(hint(0)).toContain("0,5 Liter × 2,01 €");
    expect(hint(0)).toContain("1,01 €");
    expect(view.container).not.toHaveTextContent("3,55 €");
    view.unmount();
  }
});

it("benchmarks the historical unit only against other sites using that unit", () => {
  const locations = [...sites, { ...sites[1]!, name: "West", id: "West" }];
  const points = series("soap", [20, 2], [10, 0.5]).map((p) =>
    p.branch_id === "Nord" ? { ...p, unit: "Liter" } : p,
  );
  const west = points.slice(0, 2).map((p, i) => ({
    ...p,
    id: "West" + i,
    branch_id: "West",
    value: i ? 5 : 10,
  }));
  const report = liquidReport([...points, ...west], locations);
  expect(report.rows[0]).toMatchObject({
    leader: { site: { name: "West" } },
    unit: "Flaschen",
    amount: 10,
    expected: 5,
    consumption: 17.75,
    delta: 0,
  });
  expect(report.rows[1]!.leader).toBeNull();
  expect(report.rows[1]!.best).toBeUndefined();
});

it("reports a delivery as indeterminate usage in the panel and in its calculations", () => {
  const points = series("soap", [20, 10], [18, 8]).map((p) => ({ ...p, unit: "Liter" }));
  points.push({
    ...points[0]!,
    id: "delivery",
    value: 25,
    recorded_at: "2026-11-15T06:00:00+01:00",
  });
  const report = liquidReport(points);
  expect(report.rows[0]).toMatchObject({
    stock: { value: 18 },
    amount: null,
    reach: null,
    saving: null,
    purchase: null,
  });
  const view = renderOpenSavingsPanel(<MaterialSavings report={report} siteId="Innenstadt" month={month} />);
  expect(view.container).not.toHaveTextContent("Zählungen fehlen");
  expect(view.container).toHaveTextContent("Bestand gestiegen");
  for (const index of [1, 3])
    expect(hint(index)).toContain("Verbrauch ohne Zugangsmenge nicht bestimmbar");
});

it("keeps the previous tariff in the total and its hint when the current rate changes", () => {
  const readings = series("strom", [1000, 1000], [3000, 2000]);
  const archived = {
    settings: {
      ...settings,
      prices: { strom: { standard: "0,24", branches: {} } },
      regions: [],
      readingPlan: { weekday: 1, strom: true, wasser: true, materials: [soap] },
    },
    readings,
  };
  const revised = savingsReports(
    { ...settings, currentMonth: "2026-12", closedMonths: { [month]: archived } },
    [],
    [month],
    "2026-12-15",
  );
  expect(revised[0]!.strom.total).toBe(240);
  expect(revised[0]!.strom.rows[0]!.rate).toBe(0.24);
  total(revised);
  expect(screen.getByText(/beim Monatsabschluss gespeicherten Preise und Einheiten/)).toBeVisible();
  fireEvent.focus(document.querySelector(".sp-total > div:last-child .sp-value")!);
  expect(screen.getByRole("tooltip")).toHaveTextContent("240,00 € ÷ 1 × 12");
});

it("does not fill a closed month's missing price with today's tariff", () => {
  const snapshot = {
    settings: {
      sites,
      metrics: [power, water],
      regions: [],
      readingPlan: { weekday: 1, strom: true, wasser: true, materials: [] },
    },
    readings: series("strom", [1000, 1000], [3000, 2000]),
  };
  const [closed] = savingsReports(
    { ...settings, currentMonth: "2026-12", closedMonths: { [month]: snapshot } },
    [],
    [month],
    "2026-12-15",
  );
  expect(closed!.total).toBeNull();
  expect(closed!.strom.missingPrice).toBe(true);
  renderOpenSavingsPanel(
    <SavingsMeter report={closed!.strom} siteId="Innenstadt" month={month} details={[]} closed />,
  );
  expect(hint(3)).toContain("Beim Monatsabschluss war kein Preis hinterlegt.");
});

it("never displays a positive normalized meter gap or small volume as zero", () => {
  const data = reports(series("strom", [0, 0], [1.0001, 1]))[0]!.strom;
  const view = renderOpenSavingsPanel(
    <SavingsMeter report={data} siteId="Innenstadt" month={month} details={[]} />,
  );
  expect(view.container.querySelector(".sp-stats > div:nth-child(3) strong")).toHaveTextContent(
    "0,0001 kWh",
  );
  const waterData = reports(series("wasser", [0, 0], [0.0002, 0.0001]))[0]!.wasser;
  view.rerender(<SavingsMeter report={waterData} siteId="Innenstadt" month={month} details={[]} />);
  expect(view.container.querySelector(".sp-stats > div:first-child strong")).toHaveTextContent(
    "0,0002 m³",
  );
  expect(view.container.querySelector("tbody tr:first-child td:nth-child(4)")).toHaveTextContent(
    "0,00001",
  );
});

it("keeps precise unit prices visible and excludes future purchases from savings", () => {
  vi.setSystemTime(new Date("2026-03-01T23:10:00Z")); // 02.03. in Berlin
  const purchase = {
    article: "Papier",
    supplier: "Büro",
    purchased_on: "2026-03-02",
    pack_count: 1,
    units_per_pack: 100000,
    base_unit: "Blatt",
    price_total: 1000,
    delivery_cost: 0,
    price_basis: "netto",
    vat_rate: 0,
    branch_id: "Nord",
    id: "a",
  };
  const more = { ...purchase, branch_id: "Innenstadt", id: "b", price_total: 1003 };
  query.mockReturnValue({
    data: {
      sites,
      plans: [],
      quotes: [],
      purchases: [
        purchase,
        more,
        { ...more, id: "c", price_total: 2050, purchased_on: "2026-03-03" },
      ],
    },
  });
  const view = render(<SavingsMeasurePanel company="test" />);
  expect(view.container).toHaveTextContent("0,01003 € je Blatt");
  expect(view.container).toHaveTextContent("3,00 €");
  expect(view.container).not.toHaveTextContent("Versteckte Preiserhöhung");
});

it.each(["single", "rollback", "conflict"])(
  "marks the total as partial for unusable water readings (%s) while retaining the projection",
  (problem) => {
    const readings = series("wasser", [30, 20], [20, 10]);
    const invalid =
      problem === "single"
        ? readings.filter((r) => r.recorded_at.startsWith(month + "-01"))
        : problem === "conflict"
          ? series("wasser", [10, 10], [20, 30], "01T06:00")
          : readings;
    const report = reports([...series("strom", [0, 0], [100, 50]), ...invalid])[0]!;
    expect(report).toMatchObject({ complete: false, closed: true, total: 19.5 });
    total([report]);
    expect(screen.getByText("Bisher erfasst")).toBeVisible();
    expect(document.querySelector(".sp-total > div:last-child .sp-value")).toHaveTextContent(
      "234,00 €",
    );
  },
);

it("does not mistake prior readings used for validation for activity this month", () => {
  const prior = series("wasser", [10, 10], [20, 30]).map((r) => ({
    ...r,
    recorded_at: r.recorded_at.replace(month, "2026-10"),
  }));
  const report = reports([...series("strom", [0, 0], [100, 50]), ...prior])[0]!;
  expect(report).toMatchObject({ complete: true, total: 19.5 });
});

it("explains a stationary peer rather than requesting already matching periods and floor sizes", () => {
  const report = reports(series("strom", [0, 17], [100, 17]))[0]!.strom;
  expect(report.total).toBeNull();
  renderOpenSavingsPanel(<SavingsMeter report={report} siteId="Innenstadt" month={month} details={[]} />);
  for (const index of [1, 2, 3]) {
    expect(hint(index)).toContain("Zählerstillstand am Standort Nord");
    expect(hint(index)).not.toContain("gleicher Ablesespanne");
  }
});
