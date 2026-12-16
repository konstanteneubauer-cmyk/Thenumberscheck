import { materialPriceUnit } from "./material-unit";
import { savingsDay } from "./savings";
import { inventoryValue, type Settings } from "./savings-overview";
import { branchPrice, priceNumber } from "./utility-prices";

// Both inventory and purchasing advice value the last count in its own
// Berlin month and packaging unit. Never substitute a later tariff.
export function countedStockValue(
  settings: Settings,
  site: string,
  material: string,
  reading: { recorded_at: string; unit: string; value: number | string },
) {
  const month = savingsDay(new Date(reading.recorded_at)).slice(0, 7);
  const metrics =
    settings.closedMonths?.[month]?.settings.metrics ??
    (settings.currentMonth && month < settings.currentMonth ? [] : settings.metrics);
  const metric = metrics.find((item) => item.id === material);
  const unit = metric ? materialPriceUnit(metric, reading.unit) : reading.unit;
  const tariff = unit === metric?.unit ? metric.tariff : metric?.pastPrices?.[unit];
  const rate = priceNumber(branchPrice(tariff, site));
  return { rate, value: inventoryValue(Number(reading.value), rate) };
}
