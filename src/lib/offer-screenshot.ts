import { decimalProduct, decimalSum } from "./decimal-quantity";
import { offerNumber, type OfferInputs } from "./electricity-offer";

export type ImportedOffer = Pick<OfferInputs, "newRate" | "newBase" | "bonus">;

// Only pair a price with its own label. A second tariff, percentage or amount on
// the same line must never turn a monthly instalment or a saving into a price.
const label =
  /^(arbeitspreis|verbrauchspreis|grundpreis|grundgebühr|grundgebuehr|sofort[ -]?bonus|neukunden[ -]?bonus|wechsel[ -]?bonus|gesamtbonus|bonus(?:se)? gesamt|boni gesamt|bonus)\b/i;
const euro = /€|\beur(?:o)?\b/i;
const cents = /\b(?:ct|cent)\b/i;
const tokens = /\d+(?:[.,]\d+)*/g;
const rateUnit = /kwh|kilowattstunde/i;
const monthly = /monat|\/\s*mon\b|\bp\.?\s*m\./i;
const yearly = /jahr|jährlich|jaehrlich|jahrlich|\/\s*a\b|\bp\.?\s*a\./i;

function amount(line: string, field: keyof ImportedOffer) {
  const values = line.match(tokens);
  if (
    values?.length !== 1 ||
    /%|prozent|bis zu|maximal|optional|geschätzt|voraussichtlich|abhängig|bedingt/i.test(line)
  )
    return null;
  if (/[.,][.,]|[oOilI|][.,]\d|\d[.,][oOilI|]|[oOI|]\d|\d[oOI|]/.test(line)) return null;
  if (field !== "bonus" && /[−–-]\s*\d/.test(line)) return null;
  const n = offerNumber(field, values[0]!);
  if (n === null) return null;
  if (field === "newRate") {
    if (euro.test(line) === cents.test(line) || !rateUnit.test(line)) return null;
    return decimalProduct(n, cents.test(line) ? 1 : 100);
  }
  if (!euro.test(line) || cents.test(line)) return null;
  if (field === "bonus")
    return monthly.test(line) ||
      rateUnit.test(line) ||
      yearly.test(line.replace(/im ersten (?:vertrags)?jahr/i, ""))
      ? null
      : n;
  if (monthly.test(line) === yearly.test(line)) return null;
  return decimalProduct(n, monthly.test(line) ? 12 : 1);
}

function unique(values: (number | null)[]) {
  const set = new Set(values);
  return set.size === 1 ? (values[0] ?? null) : null;
}

function format(n: number | null) {
  return n === null || !Number.isFinite(n) ? "" : String(n).replace(".", ",");
}

export function parseOfferScreenshot(text: string): ImportedOffer {
  const lines = text
    .split(/\r?\n/)
    .map((line) => line.replace(/\s+/g, " ").trim())
    .filter(Boolean);
  const rates: (number | null)[] = [],
    bases: (number | null)[] = [];
  const bonuses = new Map<string, (number | null)[]>();
  const evidence: string[] = [];
  for (let i = 0; i < lines.length; i++) {
    let line = lines[i]!;
    const name = label.exec(line)?.[1]?.toLowerCase().replace(/[ -]/g, "");
    if (!name) continue;
    const next = lines[i + 1];
    if (!/\d/.test(line) && next && /^[\s:(€\d−–-]/.test(next)) line += " " + next;
    evidence.push(line);
    if (name === "arbeitspreis" || name === "verbrauchspreis") rates.push(amount(line, "newRate"));
    else if (name.startsWith("grund")) bases.push(amount(line, "newBase"));
    else {
      const key = name === "sofortbonus" || name === "neukundenbonus" ? name : "total";
      const entries = bonuses.get(key) ?? [];
      entries.push(amount(line, "bonus"));
      bonuses.set(key, entries);
    }
  }
  const total = unique(bonuses.get("total") ?? []);
  const parts = [...bonuses.entries()]
    .filter(([key]) => key !== "total")
    .map(([, values]) => unique(values));
  const sum =
    parts.length && parts.every((n): n is number => n !== null) ? decimalSum(parts) : null;
  const bonus = bonuses.has("total") ? (!parts.length || total === sum ? total : null) : sum;
  const mixedBasis =
    evidence.some((s) => /netto/i.test(s)) && evidence.some((s) => /brutto/i.test(s));
  if (mixedBasis || new Set(rates).size > 1 || new Set(bases).size > 1)
    return { newRate: "", newBase: "", bonus: "" };
  return { newRate: format(unique(rates)), newBase: format(unique(bases)), bonus: format(bonus) };
}
