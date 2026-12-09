import { z } from "zod";

export type Utility = "strom" | "wasser";
export const tariffSchema = z.object({ standard: z.string(), branches: z.record(z.string(), z.string()) });
export type Tariff = z.infer<typeof tariffSchema>;
export const utilityPricesSchema = z.object({ strom: tariffSchema.optional(), wasser: tariffSchema.optional() });
export type UtilityPrices = z.infer<typeof utilityPricesSchema>;

export function priceNumber(raw: string): number | null {
  const value = Number(raw.replace(",", "."));
  return /^\d+(?:[.,]\d+)?$/.test(raw) && Number.isFinite(value) && value >= 0 ? value : null;
}

export function sitePrice(prices: UtilityPrices | undefined, metric: string, branchId: string) {
  if (metric !== "strom" && metric !== "wasser") return "";
  return branchPrice(prices?.[metric], branchId);
}

export function branchPrice(tariff: Tariff | undefined, branchId: string) {
  return tariff?.branches[branchId] || tariff?.standard || "";
}

export function priceError(prices: UtilityPrices | undefined, items: { tariff?: Tariff }[] = []) {
  for (const tariff of [...Object.values(prices ?? {}), ...items.map(item => item.tariff)]) {
    if (tariff && [tariff.standard, ...Object.values(tariff.branches)].some(raw => raw !== "" && priceNumber(raw) === null))
      return "Bitte geben Sie einen gültigen Preis in Euro ein.";
  }
  return null;
}
