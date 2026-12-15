// A region never grants access. Only IDs from this company's branch plan are eligible.
export type CompanyRegion = { name: string; branchIds: string[] };
type Site = { id: string };

export function normalizeRegions(raw: unknown, branches: readonly Site[]): CompanyRegion[] {
  if (!Array.isArray(raw)) return [];
  const available = new Set(branches.map((branch) => branch.id));
  const result: CompanyRegion[] = [];
  for (const entry of raw) {
    if (!entry || typeof entry.name !== "string" || !Array.isArray(entry.branchIds)) continue;
    const branchIds = entry.branchIds.filter(
      (id: unknown) => typeof id === "string" && available.delete(id),
    );
    result.push({ name: entry.name, branchIds });
  }
  return result;
}

// Keep all assigned regions. If the count would be invalid, prefer the region
// that just lost its last site, then the last empty ones in the plan.
export function fitRegionPlan(
  original: CompanyRegion[] = [],
  branches: readonly Site[],
  removedSite?: string,
) {
  const regions = normalizeRegions(original, branches);
  const excess = regions.length - branches.length;
  if (excess <= 0) return { regions, removed: [] };
  const candidates = regions.filter((region) => region.branchIds.length === 0).reverse();
  const previous = original.find((region) => removedSite && region.branchIds.includes(removedSite));
  const removed = candidates
    .sort((a, b) => Number(b.name === previous?.name) - Number(a.name === previous?.name))
    .slice(0, excess);
  const excluded = new Set(removed);
  return { regions: regions.filter((region) => !excluded.has(region)), removed };
}

export function assignBranch(
  regions: CompanyRegion[],
  index: number,
  branchId: string,
  checked: boolean,
): CompanyRegion[] {
  return regions.map((region, i) => {
    if (i === index && checked) {
      return region.branchIds.includes(branchId)
        ? region
        : { ...region, branchIds: [...region.branchIds, branchId] };
    }
    // A region hidden by decreasing the count can be restored before saving.
    // Reassigning one of its sites must also remove the original assignment.
    if (!region.branchIds.includes(branchId)) return region;
    return { ...region, branchIds: region.branchIds.filter((id) => id !== branchId) };
  });
}

export function regionNameError(regions: CompanyRegion[]): string {
  const names = new Set<string>();
  for (const region of regions) {
    const name = region.name.trim().toLocaleLowerCase("de-DE");
    if (!name) return "Bitte geben Sie jeder Region einen Namen.";
    if (names.has(name)) return "Bitte verwenden Sie jeden Regionsnamen nur einmal.";
    names.add(name);
  }
  return "";
}

export function regionSummary<T extends Site>(regions: CompanyRegion[], branches: readonly T[]) {
  const owners = new Map<string, number>();
  regions.forEach((region, i) => region.branchIds.forEach((id) => owners.set(id, i)));
  return {
    owners,
    unassigned: branches.filter((branch) => !owners.has(branch.id)),
  };
}
