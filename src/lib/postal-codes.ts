// German place/postcode pairs derived from GeoNames DE.zip, CC BY 4.0.
// https://download.geonames.org/export/zip/ · https://creativecommons.org/licenses/by/4.0/
import places from "./german-postcodes.tsv?raw";

const normalize = (city: string) => city.normalize("NFC").trim().toLocaleLowerCase("de").replace(/\s+/g, " ");
const index = new Map<string, Set<string>>();
const placesByCode = new Map<string, string[]>();
for (const line of places.trimEnd().split("\n")) {
  const [city, codes] = line.split("\t");
  if (!city || !codes) continue;
  const key = normalize(city);
  const values = index.get(key) ?? new Set<string>();
  for (const code of codes.split(",")) {
    values.add(code);
    const names = placesByCode.get(code);
    if (names) names.push(city);
    else placesByCode.set(code, [city]);
  }
  index.set(key, values);
}
export function postalPlaces(code: string): readonly string[] {
  return placesByCode.get(code) ?? [];
}
export function postalOptions(city: string) {
  return [...(index.get(normalize(city)) ?? [])].sort();
}
export function resolvedPostalCode(city: string, selected?: string | null) {
  const options = postalOptions(city);
  if (selected && /^\d{5}$/.test(selected) && (!options.length || options.includes(selected))) return selected;
  return options.length === 1 ? options[0]! : "";
}
export function teamLocation(branch: {name: string; city?: string | null; postal_code?: string | null}) {
  const city = branch.city?.trim() ?? "";
  const place = [resolvedPostalCode(city, branch.postal_code), city].filter(Boolean).join(" ");
  return [place, branch.name].filter(Boolean).join(" · ");
}
