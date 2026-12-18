import { z } from "zod";

const postcode = /^\d{5}$/;
const placeId = /^[1-9]\d{0,8}$/;
const districtSchema = z.object({
  postalCode: z.string().regex(postcode),
  sitePostalCode: z.union([z.literal(""), z.string().regex(postcode)]),
  id: z.string().regex(placeId),
  name: z.string().trim().min(1).max(100),
});
export type TariffDistrict = z.infer<typeof districtSchema>;
export type TariffDistricts = Record<string, TariffDistrict>;

export function readDistricts(raw: unknown): TariffDistricts {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  return Object.fromEntries(
    Object.entries(raw).flatMap(([site, value]) => {
      const district = districtSchema.safeParse(value);
      return district.success ? [[site, district.data]] : [];
    }),
  );
}

export function sameDistrict(a?: TariffDistrict, b?: TariffDistrict) {
  return (
    a?.postalCode === b?.postalCode &&
    a?.sitePostalCode === b?.sitePostalCode &&
    a?.id === b?.id &&
    a?.name === b?.name
  );
}

// Public comparison link destinations for the place selector at PLZ 06502.
const thalePlaces = [
  ["63415", "Thale"],
  ["82144", "Thale / Allrode"],
  ["81122", "Thale / Almsfeld"],
  ["81885", "Thale / Altenbrak"],
  ["81123", "Thale / Friedrichsbrunn"],
  ["81124", "Thale / Neinstedt"],
  ["81254", "Thale / Stecklenberg"],
  ["81886", "Thale / Treseburg"],
  ["63416", "Thale / Warnstedt"],
  ["82145", "Thale / Weddersleben"],
  ["81509", "Thale / Wendefurth"],
  ["81887", "Thale / Westerhausen"],
  ["63632", "Timmenrode"],
] as const;
const thale = thalePlaces.map(([id, name]) => ({ id, name }));
export function districtOptions(postalCode: string) {
  return postalCode === "06502" ? thale : [];
}

// A location chosen on the result page may only be reflected in the current
// comparison's q parameter. Don't persist the URL or carry over prices and filters.
export function districtIdFromResult(value: string, postalCode: string) {
  try {
    if (value.length > 16000 || !postcode.test(postalCode)) return null;
    const url = new URL(value.trim());
    if (
      url.origin !== "https://www.verivox.de" ||
      url.pathname !== "/stromvergleich/vergleich/" ||
      !url.hash.startsWith("#/?") ||
      url.username ||
      url.password
    )
      return null;
    const params = new URLSearchParams(url.hash.slice(3));
    if (
      params.get("plz") !== postalCode ||
      params.get("profile") !== "G0" ||
      params.get("product") !== "electricity"
    )
      return null;
    let id = params.get("plocation");
    const q = params.get("q");
    if (q) {
      const current: unknown = JSON.parse(atob(q.replace(/ /g, "+")));
      if (!Array.isArray(current) || current[0] !== 8 || current[1] !== 1) return null;
      id = String(current[12]);
    }
    return id && placeId.test(id) ? id : null;
  } catch {
    return null;
  }
}
