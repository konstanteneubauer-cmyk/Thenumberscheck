import { expect, it } from "vitest";
import { resolveInitialCompanySetup } from "@/lib/company-setup";
import { defaultMetrics, validateMetrics } from "@/lib/setup";
import { sitePrice } from "@/lib/utility-prices";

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
