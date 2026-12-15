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
