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
  render(<MaterialSavings report={report} siteId="Innenstadt" month={month} />);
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
  render(<MaterialSavings report={report} siteId="Innenstadt" month={month} />);
  expect(hint(1)).toContain("3 Flaschen ÷ 10 Flaschen × 4,5 Tage");
});

it("keeps the conversion to litres separate from the tariff per cubic metre", () => {
  const data = reports(series("wasser", [0, 0], [0.006, 0.001]))[0]!.wasser;
  render(<SavingsMeter report={data} siteId="Innenstadt" month={month} details={[]} />);
  const cost = hint(3);
  expect(cost).toContain("0,006 m³ − 0,001 m³ ≈ 0,005 m³ ≈ 5 Liter");
  expect(cost).toContain("0,005 m³ × 2 €/m³");
  expect(cost).toContain("0,01 €");
  expect(hint(4)).toContain("Gesamtübersicht = Ø der Monate mit berechenbarem Betrag × 12.");
});

function total(data: ReturnType<typeof reports>) {
  render(<SavingsTotal reports={data} options={[]} onRange={() => {}} onMonth={() => {}} />);
}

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
  const { rerender } = render(view("2026-11-30"));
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
          last: { site: "Nord", name: "Handseife", material: "soap", unit: "Flaschen", value: 100 },
          duration: 91,
          destinations: [],
        },
      ],
      names: new Map([["Nord", "Nord"]]),
    },
  });
  const view = render(<StockAdvicePanel companyId="test" metrics={[soap]} />);
  const stock = hint(0);
  expect(stock).toContain("100 Flaschen × 0,055 € je Flasche");
  expect(stock).toContain("5,50 €");
  view.rerender(<StockAdvicePanel companyId="test" metrics={[{ ...soap, id: "other" }]} />);
  expect(view.container).toBeEmptyDOMElement();
});

it("does not multiply four-decimal prices for large purchases", () => {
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
    const view = render(<MaterialSavings report={report} siteId="Innenstadt" month={month} />);
    expect(view.container).not.toHaveTextContent("Kein Bestand erfasst");
    expect(view.container).not.toHaveTextContent("Zuerst prüfen");
    for (const index of [0, 1, 3]) expect(hint(index)).toContain("Widersprüchliche Zählungen");
    view.unmount();
  }
});

it("keeps historical prices but removes purchase advice for a retired material", () => {
  const report = reports(series("soap", [30, 30], [20, 25]))[0]!.materials[0]!;
  const view = render(
    <MaterialSavings report={report} siteId="Innenstadt" month={month} active={false} />,
  );
  expect(view.container).toHaveTextContent("Dieser Artikel ist deaktiviert");
  expect(view.container).toHaveTextContent("0,075 €");
  expect(view.container).not.toHaveTextContent("Zuerst prüfen");
});
