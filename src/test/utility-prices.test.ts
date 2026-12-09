import { expect, it } from "vitest";
import { resolveInitialCompanySetup } from "@/lib/company-setup";
import { changeMaterialUnit, defaultMetrics, validateMetrics } from "@/lib/setup";
import { branchPrice, sitePrice } from "@/lib/utility-prices";

it("restores shared prices from company settings and applies each utility's exceptions independently", () => {
  const industry = "Restaurant / Gastronomie";
  const config = { ...defaultMetrics(industry), prices: {
    strom: { standard: "0,39", branches: { west: "0,34" } },
    wasser: { standard: "4,80", branches: {} },
  } };
  const state = resolveInitialCompanySetup({ id: "c", name: "Test" }, {
    company_id: "c", industry, planned_branch_count: 2, use_regional_managers: false,
    use_branch_managers: false, other_capacity_label: "", branch_drafts: [],
    current_step: 3, setup_completed: true, metric_config: config,
  }, [], []);
  const prices = state.metrics?.prices;
  expect(sitePrice(prices, "strom", "west")).toBe("0,34");
  expect(sitePrice(prices, "strom", "nord")).toBe("0,39");
  expect(sitePrice(prices, "wasser", "west")).toBe("4,80");
  delete prices!.strom!.branches["west"];
  expect(sitePrice(prices, "strom", "west")).toBe("0,39");
  expect(sitePrice(undefined, "strom", "west")).toBe("");
  expect(validateMetrics(config)).toBeNull();
  config.prices.wasser.standard = "-2";
  expect(validateMetrics(config)).toBeTruthy();
});

it("restores prices per material and falls back to the standard after clearing an override", () => {
  const industry = "Restaurant / Gastronomie";
  const config = defaultMetrics(industry);
  const soap = { id: "soap", group: "betriebsmittel" as const, name: "Handseife", unit: "Flaschen",
    active: true, custom: true, materialId: "soap-db", tariff: { standard: "3,99", branches: { west: "2,95" } } };
  config.items.push(soap);
  config.items[0]!.tariff = { standard: "8,50", branches: {} };
  const state = resolveInitialCompanySetup({ id: "c", name: "Test" }, {
    company_id: "c", industry, planned_branch_count: 2, use_regional_managers: false,
    use_branch_managers: false, other_capacity_label: "", branch_drafts: [],
    current_step: 3, setup_completed: true, metric_config: JSON.parse(JSON.stringify(config)),
  }, [], []);
  const items = state.metrics!.items;
  const tariff = items.find(item => item.materialId === "soap-db")!.tariff!;
  expect(branchPrice(tariff, "west")).toBe("2,95");
  expect(branchPrice(tariff, "nord")).toBe("3,99");
  expect(branchPrice(items[0]!.tariff, "west")).toBe("8,50");
  expect(branchPrice(items[1]!.tariff, "west")).toBe("");
  delete tariff.branches["west"];
  expect(branchPrice(tariff, "west")).toBe("3,99");
  expect(validateMetrics(config)).toBeNull();
  soap.tariff.branches.west = "-1";
  expect(validateMetrics(config)).toBeTruthy();
});

it("keeps standard and branch prices separate for each packaging unit", () => {
  const item = defaultMetrics("Restaurant / Gastronomie").items[0]!;
  item.tariff = { standard: "2", branches: { west: "3" } };
  const carton = changeMaterialUnit(item, "Kartons");
  expect(carton.tariff).toBeUndefined();
  carton.tariff = { standard: "12", branches: {} };
  const original = changeMaterialUnit(carton, item.unit);
  expect(original.tariff).toEqual(item.tariff);
  expect(changeMaterialUnit(original, "Kartons").tariff).toEqual(carton.tariff);
});
