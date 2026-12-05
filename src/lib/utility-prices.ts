import { z } from "zod";

export type Utility = "strom" | "wasser";
const tariff = z.object({ standard: z.string(), branches: z.record(z.string(), z.string()) });
export const utilityPricesSchema = z.object({ strom: tariff.optional(), wasser: tariff.optional() });
export type UtilityPrices = z.infer<typeof utilityPricesSchema>;

export function priceNumber(raw: string): number | null {
  const value = Number(raw.replace(",", "."));
  return /^\d+(?:[.,]\d+)?$/.test(raw) && Number.isFinite(value) && value >= 0 ? value : null;
}

export function sitePrice(prices: UtilityPrices | undefined, metric: string, branchId: string) {
  if (metric !== "strom" && metric !== "wasser") return "";
  const tariff = prices?.[metric];
  return tariff?.branches[branchId] || tariff?.standard || "";
}

export function priceError(prices: UtilityPrices | undefined) {
  for (const tariff of Object.values(prices ?? {})) {
    if (tariff && [tariff.standard, ...Object.values(tariff.branches)].some(raw => raw !== "" && priceNumber(raw) === null))
      return "Bitte geben Sie einen gültigen Preis in Euro ein.";
  }
  return null;
}
