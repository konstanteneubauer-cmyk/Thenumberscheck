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
