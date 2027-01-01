export const cleaningIndustry = "Reinigung / Gebäudereinigung";
export type CleaningSite = { kind: "customer" | "warehouse"; strom: boolean; wasser: boolean };
export type SiteUsage = { cleaningSite?: CleaningSite | null | undefined };

export function cleaningSite(value?: unknown): CleaningSite {
  const raw = value as Partial<CleaningSite> | null;
  if (raw?.kind === "warehouse") {
    return { kind: "warehouse", strom: raw.strom === true, wasser: raw.wasser === true };
  }
  return { kind: "customer", strom: false, wasser: false };
}

export function recordsAtSite(site: SiteUsage, metric: string) {
  const use = site.cleaningSite;
  if (!use) return true;
  if (use.kind === "customer") return false;
  return metric === "strom" || metric === "wasser" ? use[metric] : true;
}

export function storedCleaningSite(capacities: unknown) {
  if (!capacities || typeof capacities !== "object" || !("cleaningSite" in capacities))
    return undefined;
  return cleaningSite(capacities.cleaningSite);
}
