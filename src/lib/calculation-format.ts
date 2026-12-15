import type { Measured } from "./site-comparison";

// Final amounts are displayed in cents. Operands must retain the precision
// used in the calculation, including small rates and fractional quantities.
const number = new Intl.NumberFormat("de-DE", { maximumSignificantDigits: 12 });
const price = new Intl.NumberFormat("de-DE", {
  style: "currency",
  currency: "EUR",
  minimumFractionDigits: 2,
  maximumFractionDigits: 20,
});

export function operand(value: number) {
  return number.format(value);
}

export function unitPrice(value: number | null) {
  // Drop only floating-point noise from subtractions such as 0.065 - 0.055.
  return value === null ? "–" : price.format(Number(value.toPrecision(14)));
}

export const dateLabel = (date: string) => date.split("-").reverse().join(".");
export function comparisonNote(period?: Measured | null) {
  if (!period || (!period.newerThrough && !period.earlierFrom)) return "";
  return [
    "Vergleich vom " + dateLabel(period.from) + " bis " + dateLabel(period.to) + ".",
    period.earlierFrom ? "Frühere Einzelablesungen liegen vor dem gemeinsamen Beginn." : "",
    period.newerThrough
      ? "Neuere Einzelablesungen bis " +
        dateLabel(period.newerThrough) +
        " sind noch nicht vergleichbar."
      : "",
  ]
    .filter(Boolean)
    .join(" ");
}

export function usagePercent(difference: number) {
  const magnitude = Math.abs(difference);
  return magnitude > 0 && magnitude < 0.001
    ? "< 0,1"
    : (magnitude * 100).toLocaleString("de-DE", { maximumFractionDigits: 1 });
}
