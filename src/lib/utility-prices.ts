import { z } from "zod";

export type Utility = "strom" | "wasser";
export const tariffSchema = z.object({
  standard: z.string(),
  branches: z.record(z.string(), z.string()),
});
export type Tariff = z.infer<typeof tariffSchema>;
export const utilityPricesSchema = z.object({
  strom: tariffSchema.optional(),
  wasser: tariffSchema.optional(),
});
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

function invalidTariff(tariff: Tariff | undefined) {
  return (
    tariff &&
    [tariff.standard, ...Object.values(tariff.branches)].some(
      (raw) => raw !== "" && priceNumber(raw) === null,
    )
  );
}

export function priceError(
  prices: UtilityPrices | undefined,
  items: {
    name: string;
    unit: string;
    tariff?: Tariff;
    pastPrices?: Record<string, Tariff>;
  }[] = [],
) {
  if (Object.values(prices ?? {}).some(invalidTariff))
    return "Bitte geben Sie einen gültigen Preis in Euro ein.";
  // Prices for inactive items and previous packaging still value earlier counts.
  for (const item of items) {
    if (invalidTariff(item.tariff))
      return `Bitte geben Sie für „${item.name}“ (${item.unit}) einen gültigen Preis in Euro ein.`;
    for (const [unit, tariff] of Object.entries(item.pastPrices ?? {})) {
      if (invalidTariff(tariff))
        return `Bitte wählen Sie für „${item.name}“ erneut „${unit}“ und korrigieren Sie den Preis.`;
    }
  }
  return null;
}
