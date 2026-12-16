const forms = [
  ["Rolle", "Rollen"],
  ["Großrolle", "Großrollen"],
  ["Paket", "Pakete"],
  ["Packung", "Packungen"],
  ["Karton", "Kartons"],
  ["Flasche", "Flaschen"],
  ["Kiste", "Kisten"],
  ["Box", "Boxen"],
  ["Sack", "Säcke"],
] as const;

export function countedUnit(value: number, unit: string) {
  const match = forms.find(([one, many]) => unit === one || unit === many);
  if (!match) return unit;
  return Math.abs(value) === 1 ? match[0] : match[1];
}

// Resolve to a stored spelling, so the tariff and the comparison cohort
// agree. Unknown custom units stay distinct unless we know both forms.
export function materialPriceUnit(
  metric: { unit: string; pastPrices?: Record<string, unknown> },
  unit: string,
) {
  const single = countedUnit(1, unit);
  if (single === countedUnit(1, metric.unit)) return metric.unit;
  const plural = countedUnit(2, unit);
  return Object.hasOwn(metric.pastPrices ?? {}, single) &&
    !Object.hasOwn(metric.pastPrices ?? {}, plural)
    ? single
    : plural;
}
