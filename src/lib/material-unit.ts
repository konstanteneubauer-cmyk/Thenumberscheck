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
