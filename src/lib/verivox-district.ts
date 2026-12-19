import { z } from "zod";

const postcode = /^\d{5}$/;
const placeId = /^[1-9]\d{0,8}$/;
const districtSchema = z.object({
  postalCode: z.string().regex(postcode),
  sitePostalCode: z.union([z.literal(""), z.string().regex(postcode)]),
  // Empty for a postal-directory place without a verified comparison ID.
  id: z.union([z.literal(""), z.string().regex(placeId)]),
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
type Place = Pick<TariffDistrict, "id" | "name">;
const comparisonPlaces: Record<string, Place[]> = {
  "06502": thalePlaces.map(([id, name]) => ({ id, name })),
  "38820": [
    { id: "24837", name: "Halberstadt" },
    { id: "20749", name: "Halberstadt / Klussiedlung" },
    { id: "24838", name: "Halberstadt / Sargstedter Siedlung" },
    { id: "23805", name: "Halberstadt / Wehrstedt" },
  ],
};
export function districtOptions(postalCode: string): Place[] {
  return comparisonPlaces[postalCode] ?? [];
}
