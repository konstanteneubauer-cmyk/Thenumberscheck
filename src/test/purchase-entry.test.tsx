import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { SavingsMeasurePanel } from "@/components/savings-measure-panel";
import { insertPurchaseEntry, purchaseEntry } from "@/lib/purchase-entry";
import type { MeasureData } from "@/lib/savings-measure-data";
import { netUnitPrice } from "@/lib/savings-measures";

const api = vi.hoisted(() => ({
  read: vi.fn(),
  from: vi.fn(),
  insert: vi.fn(),
  update: vi.fn(),
  eq: vi.fn(),
  select: vi.fn(),
  single: vi.fn(),
  maybeSingle: vi.fn(),
  saved: vi.fn(),
}));
vi.mock("@/lib/savings-measure-data", () => ({ loadMeasures: api.read }));
vi.mock("@/lib/save-notice", () => ({ showSaved: api.saved, clearSaveNotice: vi.fn() }));
vi.mock("@/integrations/supabase/client", () => ({ supabase: { from: api.from } }));

const today = "2026-12-16";
const site = { id: "west", name: "West" };
const data: MeasureData = { sites: [site], purchases: [], quotes: [], plans: [], closures: [] };
const base = {
  company_id: "co",
  created_by: "me",
  created_at: today,
  updated_at: today,
  supplier: "Büro",
  unit: "Kartons",
};
const plan = {
  ...base,
  id: "p",
  article: "Seife",
  branch_id: "west",
  quantity: 2,
  status: "offen",
  window_start: "2026-12-15",
  window_end: "2026-12-20",
  separate_shipping_cost: 10,
  distribution_cost: 2,
};
const quote = { ...base, id: "q", max_quantity: 5, shared_shipping_cost: 7 };
const fields = {
  supplier: "Büro",
  article: "Seife",
  branch: "west",
  unit: "Liter",
  purchased: today,
  basis: "brutto",
  vat: "19",
  price: "1.180,50",
  shipping: "9,50",
  packs: "100",
  contents: "2,5",
};
function form(values: Record<string, string>) {
  const result = new FormData();
  for (const [k, v] of Object.entries(values)) result.set(k, v);
  return result;
}
function show(rows = data) {
  api.read.mockResolvedValue(rows);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <SavingsMeasurePanel company="co" userId="me" activeArticles={["Seife"]} />
    </QueryClientProvider>,
  );
}
beforeEach(() => {
  vi.setSystemTime(new Date(today + "T16:00:00Z"));
  for (const op of [api.from, api.select, api.eq, api.insert, api.update]) op.mockReturnValue(api);
  api.single.mockImplementation(async () => ({
    data: { id: api.insert.mock.lastCall![0].id },
    error: null,
  }));
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.resetAllMocks();
});

it("stores the German gross invoice, including shipping once, and compares per base unit", () => {
  const entry = purchaseEntry("purchase", form(fields), data, () => true);
  expect(entry.table).toBe("purchases");
  if (entry.table !== "purchases") throw Error();
  expect(netUnitPrice({ ...entry.values, id: "x" })).toBe(4);
  expect(entry.values).toMatchObject({
    base_unit: "Liter",
    vat_rate: 19,
    price_total: 1180.5,
    delivery_cost: 9.5,
    units_per_pack: 2.5,
  });
});
it.each([
  { purchased: "2026-11-30" },
  { purchased: "2026-12-17" },
  { vat: "100" },
  { price: "3," },
  { price: "-1" },
  { price: "99999999999999999,32" },
  { branch: "other" },
  { packs: "0" },
])("rejects invalid receipts %j", (override) => {
  expect(() =>
    purchaseEntry("purchase", form({ ...fields, ...override }), data, () => true),
  ).toThrow();
});
it("recomputes Berlin day on submit and rejects a disabled article or dates in reverse order", () => {
  vi.setSystemTime(new Date("2026-12-31T23:00:01Z"));
  expect(() => purchaseEntry("purchase", form(fields), data, () => true)).toThrow(/Monatsanfang/);
  expect(() => purchaseEntry("purchase", form(fields), data, () => false)).toThrow(/deaktiviert/);
  expect(() =>
    purchaseEntry(
      "plan",
      form({ ...fields, start: "2027-01-02", end: "2027-01-01" }),
      data,
      () => true,
    ),
  ).toThrow(/Lieferfenster/);
});
it("inserts once, preserves input across tab changes and reloads the list", async () => {
  const view = show();
  fireEvent.click(await screen.findByText(/Versandangebote erfassen/));
  const receipt = view.container.querySelector("form")!;
  for (const [name, value] of Object.entries(fields)) {
    if (name === "branch" || name === "vat") continue;
    const input = receipt.querySelector(`[name="${name}"]`)!;
    fireEvent.change(input, { target: { value } });
  }
  fireEvent.change(receipt.querySelector('[name="vat"]')!, { target: { value: "19" } });
  fireEvent.click(screen.getByRole("button", { name: "Bestellplan" }));
  fireEvent.click(screen.getByRole("button", { name: "Einkauf" }));
  fireEvent.submit(receipt);
  fireEvent.submit(receipt);
  await waitFor(() => expect(api.saved).toHaveBeenCalledOnce());
  expect(api.from).toHaveBeenCalledWith("purchases");
  expect(api.insert).toHaveBeenCalledOnce();
  expect(api.insert).toHaveBeenCalledWith(
    expect.objectContaining({
      company_id: "co",
      created_by: "me",
      branch_id: "west",
      article: "Seife",
      price_total: 1180.5,
      vat_rate: 19,
    }),
  );
  expect(api.read).toHaveBeenCalledTimes(2);
  expect(receipt.closest("details")).toHaveAttribute("open");
});
it("checks a lost reply using only the original company and id", async () => {
  const entry = purchaseEntry(
    "plan",
    form({ ...fields, start: today, end: "2026-12-30", quantity: "8", distribution: "0" }),
    data,
    () => true,
  );
  const row = { ...entry.values, id: "x", company_id: "co", created_by: "me" };
  api.single.mockRejectedValue(new Error("offline"));
  api.maybeSingle
    .mockResolvedValueOnce({ data: row })
    .mockResolvedValueOnce({ data: { ...row, quantity: 9 } });
  await insertPurchaseEntry(entry, "co", "me", "x");
  expect(api.insert).toHaveBeenCalledOnce();
  expect(api.eq).toHaveBeenCalledWith("id", "x");
  expect(api.eq).toHaveBeenCalledWith("company_id", "co");
  await expect(insertPurchaseEntry(entry, "co", "me", "x")).rejects.toThrow(/Liste prüfen/);
});
it("closes only the selected company's unchanged open order", async () => {
  show({ ...data, plans: [plan] });
  api.maybeSingle.mockResolvedValue({ data: { id: plan.id } });
  fireEvent.click(await screen.findByText(/Versandangebote erfassen/));
  fireEvent.click(screen.getByRole("button", { name: "Bestellplan" }));
  fireEvent.click(screen.getByRole("button", { name: "Als erledigt markieren" }));
  await waitFor(() => expect(api.saved).toHaveBeenCalledOnce());
  expect(api.update).toHaveBeenCalledWith({ status: "erledigt" });
  expect(api.eq.mock.calls).toEqual([
    ["company_id", "co"],
    ["id", "p"],
    ["status", "offen"],
    ["updated_at", today],
  ]);
});
it("does not overwrite a changed shipping quote or duplicate an equivalent unit", async () => {
  const rows = { ...data, quotes: [quote] };
  expect(() =>
    purchaseEntry(
      "quote",
      form({ supplier: " büro ", unit: "Karton", maximum: "4", shipping: "6" }),
      rows,
      () => true,
    ),
  ).toThrow(/bereits/);
  expect(
    purchaseEntry(
      "quote",
      form({ supplier: "Nord", unit: "Karton", maximum: "4", shipping: "6,70" }),
      rows,
      () => true,
    ),
  ).toMatchObject({
    table: "supplier_shipping_quotes",
    values: { max_quantity: 4, shared_shipping_cost: 6.7 },
  });
  show(rows);
  api.maybeSingle.mockResolvedValue({ data: null });
  fireEvent.click(await screen.findByText(/Versandangebote erfassen/));
  fireEvent.click(screen.getByRole("button", { name: "Versandangebot" }));
  fireEvent.click(screen.getByRole("button", { name: "Angebot ändern" }));
  fireEvent.change(screen.getByDisplayValue("7"), { target: { value: "9,75" } });
  fireEvent.click(screen.getByRole("button", { name: "Änderungen speichern" }));
  expect(await screen.findByRole("alert")).toHaveTextContent(/geändert/);
  expect(api.saved).not.toHaveBeenCalled();
  expect(api.update).toHaveBeenCalledWith({ shared_shipping_cost: 9.75, max_quantity: 5 });
  expect(api.eq).toHaveBeenCalledWith("updated_at", today);
  expect(api.eq).toHaveBeenCalledWith("shared_shipping_cost", 7);
});
it("shows only feasible dates and identifies the bundled articles and counts", async () => {
  const rows = {
    ...data,
    sites: [site, { id: "n", name: "Nord" }],
    quotes: [quote],
    plans: [plan, { ...plan, article: "Papier", id: "n2", branch_id: "n" }],
  };
  const view = show(rows);
  await screen.findByText(/Bestellungen bündeln/);
  const item = view.container.querySelector(".sp-advice:not(.tnc-purchase-entry)")!;
  expect(item).toHaveTextContent("16.12.2026 bis 20.12.2026");
  expect(item).toHaveTextContent("Nord · Papier · 2 Kartons");
  expect(item).toHaveTextContent("West · Seife · 2 Kartons");
  expect(item).toHaveTextContent("11,00 €");
});

it("retains the plan draft and original purchase date across Berlin midnight on January 1", async () => {
  const view = show();
  fireEvent.click(await screen.findByText(/Versandangebote erfassen/));
  fireEvent.click(screen.getByRole("button", { name: "Bestellplan" }));
  const plan = view.container.querySelectorAll("form")[1]!;
  fireEvent.change(plan.querySelector('[name="article"]')!, { target: { value: "Vordrucke" } });
  vi.setSystemTime(new Date("2026-12-31T23:00:01Z"));
  fireEvent.focus(window);
  await waitFor(() => expect(api.read).toHaveBeenCalledTimes(2));
  await waitFor(() => expect(screen.getByDisplayValue("Vordrucke")).toBeEnabled());
  expect(screen.getByDisplayValue("Vordrucke")).toBeVisible();
  fireEvent.click(screen.getByRole("button", { name: "Einkauf" }));
  const date = view.container.querySelector('[name="purchased"]')!;
  expect(date).toHaveValue(today);
  expect(date).toHaveAttribute("min", "2027-01-01");
});

it.each([408, 429])("verifies the original receipt once after HTTP %i", async (status) => {
  const entry = purchaseEntry("purchase", form(fields), data, () => true);
  const row = { ...entry.values, company_id: "co", created_by: "me", id: "x" };
  api.single.mockResolvedValue({ data: null, error: { message: "timeout" }, status });
  api.maybeSingle.mockResolvedValue({ data: row });
  await insertPurchaseEntry(entry, "co", "me", "x");
  expect(api.insert).toHaveBeenCalledOnce();
  expect(api.maybeSingle).toHaveBeenCalledOnce();
  expect(api.eq).toHaveBeenCalledWith("id", "x");
});

it("does not reconfirm a rejected receipt", async () => {
  const entry = purchaseEntry("purchase", form(fields), data, () => true);
  api.single.mockResolvedValue({ data: null, error: { message: "invalid" }, status: 400 });
  await expect(insertPurchaseEntry(entry, "co", "me", "x")).rejects.toThrow("abgelehnt");
  expect(api.maybeSingle).not.toHaveBeenCalled();
});
