import type { ReadingInput } from "./reader-workspace";

// Raw readings must keep their saved precision. Derived quantities and currency
// have separate display rules so they do not expose floating-point noise.
const readingFormat = new Intl.NumberFormat("de-DE", { maximumSignificantDigits: 21 });
export function formatReadingValue(value: number | string): string {
  return readingFormat.format(Number(value));
}

// Prefer the grouping shown in the German history. A lone dot is still a
// decimal separator when grouping is impossible, e.g. 0.125 or 1234.567.
const groupedReading = /^[1-9]\d{0,2}(?:\.\d{3})+(?:,\d+)?$/;
function decimalValue(input: string): string {
  const raw = input.trim();
  if (groupedReading.test(raw)) return raw.replaceAll(".", "").replace(",", ".");
  if (!/^(?:\d+|\d*[,.]\d+)$/.test(raw)) return "NaN";
  return raw.replace(",", ".");
}

export function parseReadingValue(input: string): number {
  return Number(decimalValue(input));
}

export function readingValueHint(input: string, unit: string): string {
  const raw = input.trim();
  if (!groupedReading.test(raw) || raw.includes(",") || raw.indexOf(".") !== raw.lastIndexOf(".")) {
    return "";
  }
  return `Der Punkt trennt Tausender. Gespeichert werden ${parseReadingValue(raw)} ${unit}. Für Nachkommastellen bitte ein Komma verwenden.`;
}

type ReadingAmount = Pick<ReadingInput, "value" | "readingType"> & { unit?: string };

export function validateReadingAmount(input: ReadingAmount): string | null {
  const decimal = decimalValue(input.value);
  const value = Number(decimal);
  const stock = input.readingType === "betriebsmittel";
  if (!Number.isFinite(value) || value < 0 || value > 1_000_000_000) {
    return stock
      ? "Bitte einen gültigen Bestand von 0 bis 1.000.000.000 ohne Einheit eingeben."
      : "Bitte einen gültigen Zählerstand von 0 bis 1.000.000.000 ohne Einheit eingeben, z. B. 1.675,33.";
  }
  // Match the database rule for materials. Check the decimal text before
  // a very small fractional part can round to a whole JS number.
  if (stock && input.unit !== "kg" && input.unit !== "Liter" && /\.\d*[1-9]/.test(decimal)) {
    return input.unit
      ? `Für die Einheit „${input.unit}“ bitte nur ganze Zahlen eingeben.`
      : "Bitte zuerst ein Betriebsmittel auswählen.";
  }
  // The RPC transports a JS number. Reject an input that would become a
  // different decimal on the wire (including underflow to zero).
  const [whole, fraction = ""] = decimal.split(".");
  const digits = fraction.replace(/0+$/, "");
  const entered = (whole!.replace(/^0+/, "") || "0") + (digits ? "," + digits : "");
  if (entered !== formatReadingValue(value).replaceAll(".", "")) {
    return "Dieser Wert kann nicht ohne Rundung gespeichert werden. Bitte die Nachkommastellen prüfen.";
  }
  return null;
}
