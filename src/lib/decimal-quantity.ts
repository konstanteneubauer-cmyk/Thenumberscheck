// Use the decimal digits of the recorded values. Rounding only the final
// product cannot recover digits lost in e.g. 637.26 - 612.11 - 25.
function decimal(value: number) {
  const [mantissa, power = "0"] = value.toString().split("e");
  const [integer, fraction = ""] = mantissa!.split(".");
  return { digits: BigInt(integer! + fraction), exponent: Number(power) - fraction.length };
}

export function decimalSum(values: number[]) {
  if (values.every(Number.isSafeInteger)) {
    const sum = values.reduce((a, b) => a + b, 0);
    if (Number.isSafeInteger(sum)) return sum;
  }
  if (!values.every(Number.isFinite)) return NaN;
  const terms = values.map(decimal);
  const exponent = terms.reduce((n, value) => Math.min(n, value.exponent), 0);
  const digits = terms.reduce(
    (total, term) => total + term.digits * 10n ** BigInt(term.exponent - exponent),
    0n,
  );
  return Number(digits + "e" + exponent);
}

export function decimalProduct(a: number, b: number) {
  if (!Number.isFinite(a) || !Number.isFinite(b)) return NaN;
  if (b === 1) return a;
  const x = decimal(a);
  const y = decimal(b);
  return Number(x.digits * y.digits + "e" + (x.exponent + y.exponent));
}

// Subtract before dividing. A per-seat or per-area rate can be a repeating
// decimal even when the underlying quantities and the final difference are exact.
export function usageGap(actual: number, size: number, reference: number, referenceSize: number) {
  const gap =
    decimalSum([decimalProduct(actual, referenceSize), -decimalProduct(reference, size)]) /
    referenceSize;
  return Math.abs(gap) < 1e-9 ? 0 : gap;
}
