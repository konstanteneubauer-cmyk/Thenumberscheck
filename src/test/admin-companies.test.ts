import { describe, expect, it, vi } from "vitest";
import { correctBranch, correctCompany, filterCompanies, loadAdminCompanies, loadAdminCompany } from "@/lib/admin-companies";

const companyA = "00000000-0000-4000-8000-000000000001";
const companyB = "00000000-0000-4000-8000-000000000002";
const branchId = "00000000-0000-4000-8000-000000000003";
const client = (data: unknown, error: unknown = null) => ({ rpc: vi.fn(async () => ({ data, error })) });
const workspace = (id: string) => ({ company: { id, name: "Testunternehmen" }, branches: [], readings: [] });

describe("Admin company data", () => {
  it("retains approved companies with zero branches and actual supplied counts", async () => {
    const rows = [{ id: companyA, name: "Nordlicht", branch_count: 3 }, { id: companyB, name: "Sonnenhof", branch_count: 0 }];
    const c = client(rows);
    expect(await loadAdminCompanies(c)).toEqual(rows);
    expect(c.rpc).toHaveBeenCalledWith("tnc_admin_list_companies");
  });
  it("searches only company names, ignoring casing and surrounding spaces", () => {
    expect(filterCompanies([{ id: companyA, name: "Nordlicht", branch_count: 3 }, { id: companyB, name: "Sonnenhof", branch_count: 0 }], "  SONNEN ").map(row => row.id)).toEqual([companyB]);
  });
  it("never falls back to demo data when the server denies a read", async () => {
    await expect(loadAdminCompanies(client(null, { message: "Keine Berechtigung" }))).rejects.toThrow();
  });
  it("scopes each opened workspace to the selected company", async () => {
    const a = client(workspace(companyA)); const b = client(workspace(companyB));
    expect((await loadAdminCompany(companyA, a)).company.id).toBe(companyA);
    expect((await loadAdminCompany(companyB, b)).company.id).toBe(companyB);
    expect(b.rpc).toHaveBeenCalledWith("tnc_admin_company_workspace", { p_company_id: companyB });
  });
  it("rejects data from the previous company", async () => {
    await expect(loadAdminCompany(companyB, client(workspace(companyA)))).rejects.toThrow("Unternehmenszuordnung");
  });
  it("rejects a branch from a different company", async () => {
    await expect(loadAdminCompany(companyA, client({ ...workspace(companyA), branches: [{ id: branchId, company_id: companyB, name: "Andere Filiale", city: null, area_sqm: null }] }))).rejects.toThrow("Unternehmenszuordnung");
  });
  it("sends only permitted correction fields and selected IDs", async () => {
    const c = client(null);
    await correctBranch(companyA, branchId, " Thale ", "125,5", c);
    expect(c.rpc).toHaveBeenCalledWith("tnc_admin_correct_branch", { p_company_id: companyA, p_branch_id: branchId, p_city: "Thale", p_area_sqm: 125.5 });
  });
  it("does not report success for a denied correction", async () => {
    await expect(correctCompany(companyA, "Neuer Name", client(null, { message: "Keine Berechtigung" }))).rejects.toThrow("nicht gespeichert");
  });
  it("rejects an invalid area before requesting a write", async () => {
    const c = client(null);
    await expect(correctBranch(companyA, branchId, "Thale", "0", c)).rejects.toThrow();
    expect(c.rpc).not.toHaveBeenCalled();
  });
});