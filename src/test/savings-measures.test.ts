import { describe, expect, it } from "vitest";
import {
  netUnitPrice,
  comparePurchasePrices,
  detectHiddenIncreases,
  suggestBundles,
  closureConsumption,
} from "../lib/savings-measures";

const purchase = {
  id: "1",
  branch_id: "a",
  article: "Papier",
  supplier: "Büro",
  purchased_on: "2026-03-01",
  pack_count: 1,
  units_per_pack: 18,
  base_unit: "Rolle",
  price_total: 30,
  delivery_cost: 0,
  price_basis: "netto",
  vat_rate: 0,
};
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
  distribution_cost: 2,
  status: "offen",
};
const reading = {
  id: "1",
  branch_id: "a",
  reading_type: "wasser",
  unit: "m³",
  value: 120,
  recorded_at: "2026-03-01T10:00:00Z",
};

describe("Sparmaßnahmen", () => {
  it("vergleicht gleiche Basiseinheiten standortübergreifend und rechnet inklusive Versand netto", () => {
    expect(
      netUnitPrice({
        ...purchase,
        price_basis: "brutto",
        vat_rate: 19,
        price_total: 107.1,
        delivery_cost: 11.9,
        units_per_pack: 50,
      }),
    ).toBeCloseTo(2);
    const cheaper = { ...purchase, branch_id: "b", price_total: 18 };
    expect(comparePurchasePrices([purchase, cheaper])).toMatchObject([
      { lastSaving: expect.closeTo(12) },
    ]);
    expect(comparePurchasePrices([purchase, { ...cheaper, base_unit: "Blatt" }])).toEqual([]);
  });
  it("erkennt eine kleinere Packung bei unverändertem Preis", () => {
    const next = { ...purchase, id: "2", purchased_on: "2026-04-01", units_per_pack: 15 };
    expect(detectHiddenIncreases([purchase, next])).toMatchObject([
      { percent: expect.closeTo(20) },
    ]);
  });
  it("zieht gemeinsamen Versand und Verteilung ab und prüft das Lieferfenster", () => {
    const second = {
      ...order,
      id: "2",
      branch_id: "b",
      separate_shipping_cost: 9,
      distribution_cost: 3,
    };
    const quotes = [
      { supplier: "Büro", unit: "Packung", shared_shipping_cost: 7, max_quantity: 5 },
    ];
    expect(suggestBundles([order, second], quotes)[0]).toMatchObject({
      status: "saving",
      saving: 10,
    });
    expect(
      suggestBundles(
        [order, { ...second, window_start: "2026-03-06", window_end: "2026-03-07" }],
        quotes,
      ),
    ).toEqual([]);
    expect(suggestBundles([order, second], [])).toMatchObject([{ status: "incomplete" }]);
  });
  it("berechnet nur zeitlich geordnete Ablesungen für denselben Standort und Zählertyp", () => {
    const period = {
      id: "p",
      branch_id: "a",
      reading_type: "wasser",
      closed: reading,
      reopened: { ...reading, id: "2", value: 120.18, recorded_at: "2026-03-02T10:00:00Z" },
    };
    expect(closureConsumption(period).liters).toBeCloseTo(180);
    expect(
      closureConsumption({ ...period, reopened: { ...period.reopened, branch_id: "b" } }).status,
    ).toBe("mismatch");
    expect(closureConsumption({ ...period, reopened: reading }).status).toBe("order");
  });
});

it("retains small unit differences when they add up to a material saving", () => {
  const cheaper = { ...purchase, branch_id: "b", price_total: 1000, units_per_pack: 100000 };
  const costly = { ...cheaper, branch_id: "a", price_total: 1003 };
  expect(comparePurchasePrices([costly, cheaper])).toMatchObject([
    { site: "a", lastSaving: expect.closeTo(3) },
  ]);
  expect(
    detectHiddenIncreases([
      { ...cheaper, branch_id: "a" },
      { ...costly, purchased_on: "2026-03-02" },
    ]),
  ).toMatchObject([{ percent: expect.closeTo(0.3) }]);
});

it("uses the last recorded purchase of the day regardless of random IDs or input order", () => {
  const initial = { ...purchase, id: "z", created_at: "2026-03-01T10:00:00Z", price_total: 18 };
  const revised = { ...purchase, id: "a", created_at: "2026-03-01T11:00:00Z", price_total: 36 };
  const next = { ...purchase, id: "b", purchased_on: "2026-03-02", price_total: 27 };
  const free = { ...purchase, id: "c", branch_id: "b", price_total: 0 };
  for (const day of [
    [initial, revised],
    [revised, initial],
  ]) {
    expect(comparePurchasePrices([...day, free])).toMatchObject([
      { site: "a", lastSaving: 36, percent: null },
    ]);
    expect(detectHiddenIncreases([...day, next])).toEqual([]);
  }
});

it("includes decimal quantities exactly at the supplier limit", () => {
  const quote = { supplier: "Büro", unit: "kg", shared_shipping_cost: 5, max_quantity: 0.3 };
  const first = { ...order, unit: "kg", quantity: 0.1 };
  const second = { ...first, id: "2", branch_id: "b", quantity: 0.2 };
  expect(suggestBundles([first, second], [quote])).toMatchObject([{ quantity: 0.3, saving: 13 }]);
  expect(suggestBundles([first, { ...second, quantity: 0.201 }], [quote])).toEqual([]);
});

it("checks actual instants and meter precision when a closure crosses the autumn clock change", () => {
  const period = {
    id: "p",
    branch_id: "a",
    reading_type: "wasser",
    closed: { ...reading, recorded_at: "2026-10-25T02:45:00+02:00" },
    reopened: { ...reading, id: "2", value: 120.001, recorded_at: "2026-10-25T02:15:00+01:00" },
  };
  expect(closureConsumption(period)).toMatchObject({
    status: "consumption",
    hours: 0.5,
    liters: 1,
  });
  expect(closureConsumption({ ...period, closed: { ...reading, recorded_at: "" } })).toMatchObject({
    status: "missing",
  });
});

it("retains a half-cent saving before rounding when a pack costs 1.05 € for six", () => {
  const cheaper = { ...purchase, branch_id: "b", price_total: 1.05, units_per_pack: 6 };
  const costly = { ...purchase, branch_id: "a", price_total: 0.18, units_per_pack: 1 };
  expect(comparePurchasePrices([costly, cheaper])).toMatchObject([
    { site: "a", diffPerUnit: 0.005, lastSaving: 0.005 },
  ]);
});

describe("Teillieferungen", () => {
  const quote = { supplier: "Büro", unit: "Packung", shared_shipping_cost: 7, max_quantity: 5 };
  const b = { ...order, id: "2", branch_id: "b" };
  const c = { ...order, id: "3", branch_id: "c" };

  it("keeps an unused plan available for a later shared window", () => {
    const early = { ...order, id: "early", window_end: "2026-03-02" };
    const middle = { ...order, window_start: "2026-03-02", window_end: "2026-03-06" };
    const late = { ...b, window_start: "2026-03-05", window_end: "2026-03-07" };
    expect(suggestBundles([late, early, middle], [quote])).toMatchObject([
      { saving: 11, quantity: 4, windowStart: "2026-03-05", windowEnd: "2026-03-06" },
    ]);
  });

  it("finds two sites when three exceed the limit and never reuses a plan", () => {
    const bundles = suggestBundles([order, b, c], [quote]);
    expect(bundles).toMatchObject([{ saving: 11, quantity: 4 }]);
    const four = suggestBundles([c, b, order, { ...order, branch_id: "d", id: "4" }], [quote]);
    expect(four).toMatchObject([{ saving: 11 }, { saving: 11 }]);
    expect(new Set(four.flatMap((s) => s.orders.map((o) => o.id))).size).toBe(4);
  });

  it("can pick a profitable triple while no pair or full shipment works", () => {
    const d = { ...order, branch_id: "d", id: "4", separate_shipping_cost: 5 };
    const terms = { ...quote, max_quantity: 6, shared_shipping_cost: 20 };
    expect(suggestBundles([d, b, c, order], [terms])).toMatchObject([
      { separate: 30, distribution: 4, saving: 6 },
    ]);
  });

  it("does not suppress a valid subset for unknown costs or excessive distribution costs", () => {
    for (const extra of [
      { ...c, distribution_cost: null },
      { ...c, quantity: 6 },
      { ...c, separate_shipping_cost: 0, distribution_cost: 2 },
    ]) {
      expect(suggestBundles([order, extra, b], [{ ...quote, max_quantity: 7 }])).toMatchObject([
        { quantity: 4, saving: 11 },
      ]);
    }
  });

  it("uses the combined receiving site's costs when choosing a subgroup", () => {
    const expensive = { ...order, distribution_cost: 7 };
    const another = { ...expensive, id: "5" };
    const ship = { ...b, distribution_cost: 11 };
    expect(
      suggestBundles(
        [expensive, another, ship, { ...c, quantity: 7 }],
        [{ ...quote, max_quantity: 6 }],
      ),
    ).toMatchObject([{ hub: "a", saving: 12, quantity: 6 }]);
  });

  it("matches an equivalent singular unit without merging unrelated packs", () => {
    const accepted = { ...b, unit: "Packungen" };
    expect(suggestBundles([order, accepted], [{ ...quote, unit: "packungen" }])).toMatchObject([
      { saving: 11 },
    ]);
    expect(suggestBundles([order, { ...b, unit: "Kisten" }], [quote])).toEqual([]);
    const cheaper = { ...purchase, branch_id: "b", price_total: 18 };
    expect(comparePurchasePrices([purchase, { ...cheaper, base_unit: "Rollen" }])).toMatchObject([
      { lastSaving: expect.closeTo(12) },
    ]);
    expect(comparePurchasePrices([purchase, { ...cheaper, base_unit: "Großrollen" }])).toEqual([]);
  });
});

it("does not reserve a plan for an unpriced shipment if it can be bundled later", () => {
  const quote = { supplier: "Büro", unit: "Packung", shared_shipping_cost: 7, max_quantity: 5 };
  const early = {
    ...order,
    id: "early",
    branch_id: "c",
    distribution_cost: null,
    window_end: "2026-03-02",
  };
  const late = {
    ...order,
    id: "late",
    branch_id: "b",
    window_start: "2026-03-05",
    window_end: "2026-03-07",
  };
  expect(suggestBundles([early, order, late], [quote])).toMatchObject([
    { saving: 11, quantity: 4, windowStart: "2026-03-05", windowEnd: "2026-03-05" },
  ]);
});

it("resolves the order of closure readings and same-day purchases within a millisecond", () => {
  const first = "2026-03-01T10:00:00.123400Z";
  const second = "2026-03-01T10:00:00.123500Z";
  const period = {
    id: "p",
    branch_id: "a",
    reading_type: "wasser",
    closed: { ...reading, recorded_at: first },
    reopened: { ...reading, id: "2", value: 120.001, recorded_at: second },
  };
  expect(closureConsumption(period)).toMatchObject({ status: "consumption", liters: 1 });
  const corrected = { ...purchase, id: "2", price_total: 54, created_at: second };
  const other = { ...purchase, id: "3", branch_id: "b", price_total: 18 };
  expect(
    comparePurchasePrices([{ ...purchase, created_at: first }, corrected, other]),
  ).toMatchObject([{ site: "a", lastSaving: 36 }]);
});
