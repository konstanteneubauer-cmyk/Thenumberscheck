import { decimalProduct, decimalSum } from "./decimal-quantity";
import { readingMillis } from "./reading-time";
import { savingsDay } from "./savings";
import type { Sample } from "./site-comparison";
import { priceNumber } from "./utility-prices";

const dayMs = 86_400_000;

export function annualElectricity(readings: Sample[], branch: string, today: string) {
  // Use only measured intervals in the last year. Never annualise an isolated
  // reading, a reset, conflicting simultaneous readings or a fraction of a day.
  const dayFloor = Date.parse(today) - 365 * dayMs;
  const points = readings
    .filter((point) => point.branch_id === branch)
    .map((point) => ({ point, time: readingMillis(point.recorded_at) }))
    .filter(({ time }) => Number.isFinite(time) && time >= dayFloor - dayMs)
    .map((entry) => ({ ...entry, day: savingsDay(new Date(entry.time)) }))
    .filter(({ day }) => day <= today && Date.parse(day) >= dayFloor)
    .sort((a, b) => a.time - b.time);
  const first = points[0],
    last = points.at(-1);
  if (!first || !last || last.time - first.time < dayMs) return null;
  if (
    points.some(({ point, time }, index) => {
      const prev = points[index - 1];
      return (
        point.unit !== "kWh" ||
        !Number.isFinite(point.value) ||
        point.value < 0 ||
        (prev &&
          (point.value < prev.point.value ||
            (time === prev.time && point.value !== prev.point.value)))
      );
    })
  )
    return null;
  const duration = (last.time - first.time) / dayMs;
  const quantity = decimalSum([last.point.value, -first.point.value]);
  const kWh = Math.round((quantity * 365) / duration);
  if (!Number.isSafeInteger(kWh)) return null;
  return { kWh, from: first.day, to: last.day, estimated: duration !== 365 };
}

export type OfferInputs = {
  usage: string;
  oldRate: string;
  oldBase: string;
  newRate: string;
  newBase: string;
  bonus: string;
};

export function offerNumber(field: keyof OfferInputs, value: string) {
  const raw = value.trim();
  if (field === "bonus" && !raw) return 0;
  // German invoices commonly write a quantity or annual charge as 24.000,50.
  // Tariff rates can themselves have three fractional digits (e.g. 27.123 ct).
  const grouped =
    field !== "oldRate" && field !== "newRate" && /^\d{1,3}(?:\.\d{3})+(?:,\d+)?$/.test(raw);
  return priceNumber(grouped ? raw.replaceAll(".", "") : raw);
}

export function compareElectricityOffer(input: OfferInputs) {
  const usage = offerNumber("usage", input.usage);
  const oldRate = offerNumber("oldRate", input.oldRate);
  const oldBase = offerNumber("oldBase", input.oldBase);
  const newRate = offerNumber("newRate", input.newRate);
  const newBase = offerNumber("newBase", input.newBase);
  const bonus = offerNumber("bonus", input.bonus);
  if (
    usage === null ||
    oldRate === null ||
    newRate === null ||
    oldBase === null ||
    newBase === null ||
    bonus === null
  )
    return null;
  const costs = (rate: number, base: number) =>
    Math.round(decimalSum([decimalProduct(usage, rate), decimalProduct(base, 100)]));
  const oldCents = costs(oldRate, oldBase),
    newCents = costs(newRate, newBase);
  const bonusCents = Math.round(decimalProduct(bonus, 100));
  const annualCents = oldCents - newCents;
  const firstCents = annualCents + bonusCents;
  if (![oldCents, newCents, bonusCents, annualCents, firstCents].every(Number.isSafeInteger))
    return null;
  return { annual: annualCents / 100, bonus: bonusCents / 100, firstYear: firstCents / 100 };
}
