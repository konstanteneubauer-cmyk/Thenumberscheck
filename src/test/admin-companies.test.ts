import { describe, expect, it, vi } from "vitest";
import { adminCompanyDashboardState, correctBranch, correctCompany, filterCompanies, loadAdminCompanies, loadAdminCompany } from "@/lib/admin-companies";
import { getCompanyDashboardSummary } from "@/components/company-dashboard";

const companyA = "00000000-0000-4000-8000-000000000001";
const companyB = "00000000-0000-4000-8000-000000000002";
const branchId = "00000000-0000-4000-8000-000000000003";
const branch = { id: branchId, company_id: companyA, name: "West", city: "Halle", area_sqm: 100 };
const client = (data: unknown, error: unknown = null) => ({ rpc: vi.fn(async () => ({ data, error })) });
const workspace = (id: string) => ({ company: { id, name: "Testunternehmen" }, branches: [], readings: [], reading_total: 0, setup: null, materials: [] });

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
    await expect(loadAdminCompany(companyA, client({ ...workspace(companyA), branches: [{ id: branchId, company_id: companyB, name: "Andere Standort", city: null, area_sqm: null }] }))).rejects.toThrow("Unternehmenszuordnung");
  });
  it("sends the original and proposed branch values together in one checked correction", async () => {
    const c = client(null);
    const saved = await correctBranch(companyA, branch, " Thale ", "1.000,25", c);
    expect(c.rpc).toHaveBeenCalledTimes(1);
    expect(c.rpc).toHaveBeenCalledWith("tnc_admin_correct_branch_checked", {
      p_company_id: companyA,
      p_branch_id: branchId,
      p_city: "Thale",
      p_area_sqm: 1000.25,
      p_expected_name: "West",
      p_expected_city: "Halle",
      p_expected_area_sqm: 100,
    });
    expect(saved).toEqual({ ...branch, city: "Thale", area_sqm: 1000.25 });
  });
  it("preserves nulls and uses the acknowledged values when correcting the same site again", async () => {
    const c = client(null);
    const saved = await correctBranch(companyA, branch, "", "", c);
    await correctBranch(companyA, saved, "Halle", "125,5", c);
    expect(c.rpc).toHaveBeenLastCalledWith("tnc_admin_correct_branch_checked", {
      p_company_id: companyA,
      p_branch_id: branchId,
      p_city: "Halle",
      p_area_sqm: 125.5,
      p_expected_name: "West",
      p_expected_city: null,
      p_expected_area_sqm: null,
    });
  });
  it.each([
    ["40001", /zwischenzeitlich/],
    ["PGRST202", /nicht gespeichert/],
    ["42501", /nicht gespeichert/],
  ] as const)("never retries an admin correction after %s", async (code, message) => {
    const c = client(null, { code });
    await expect(correctBranch(companyA, branch, "Thale", "100", c)).rejects.toThrow(message);
    expect(c.rpc).toHaveBeenCalledTimes(1);
    expect(c.rpc).toHaveBeenCalledWith("tnc_admin_correct_branch_checked", expect.any(Object));
  });
  it("rejects a correction of a branch belonging to a different company", async () => {
    const c = client(null);
    await expect(correctBranch(companyB, branch, "Thale", "100", c)).rejects.toThrow(
      /Unternehmenszuordnung/,
    );
    expect(c.rpc).not.toHaveBeenCalled();
  });
  it("does not report success for a denied correction", async () => {
    await expect(correctCompany(companyA, "Neuer Name", client(null, { message: "Keine Berechtigung" }))).rejects.toThrow("nicht gespeichert");
  });
  it("rejects an invalid area before requesting a write", async () => {
    const c = client(null);
    await expect(correctBranch(companyA, branch, "Thale", "0", c)).rejects.toThrow();
    expect(c.rpc).not.toHaveBeenCalled();
  });
  it("keeps complete totals independent of the 100-row excerpt", async () => {
    const loaded = await loadAdminCompany(companyA, client({ ...workspace(companyA), reading_total: 125 }));
    expect(loaded.reading_total).toBe(125);
    expect(loaded.readings).toHaveLength(0);
  });
  it("shares actual persisted branch counts without promoting raw values to completed reports", async () => {
    const branches = [1, 2, 3].map(n => ({ id: `00000000-0000-4000-8000-00000000000${n + 2}`, company_id: companyA, name: `Athos ${n}`, city: "Halle", area_sqm: 100, capacity_counts: { seats: 30 } }));
    const loaded = await loadAdminCompany(companyA, client({ ...workspace(companyA), branches, reading_total: 125 }));
    const state = adminCompanyDashboardState(loaded);
    expect(state.branches.map(branch => branch.name)).toEqual(["Athos 1", "Athos 2", "Athos 3"]);
    expect(state.branches[0]?.counts).toEqual({ seats: "30" });
    expect(getCompanyDashboardSummary(state)).toEqual({ total: 3, complete: 0, missing: 3, flagged: 0 });
  });
  it("keeps unfinished setup drafts out of dashboard totals without launching onboarding", async () => {
    const loaded = await loadAdminCompany(companyA, client({ ...workspace(companyA), setup: { company_id: companyA, industry: "Restaurant / Gastronomie", planned_branch_count: 2, use_regional_managers: false, use_branch_managers: false, other_capacity_label: "", branch_drafts: [{ id: "draft", name: "Entwurf", city: "", area: "", counts: {} }], metric_config: null, current_step: 2, setup_completed: false } }));
    const state = adminCompanyDashboardState(loaded);
    expect(state.setupCompleted).toBe(false);
    expect(getCompanyDashboardSummary(state).total).toBe(0);
  });
  it("rejects foreign setup or material identities and unavailable full totals", async () => {
    await expect(loadAdminCompany(companyA, client({ ...workspace(companyA), materials: [{ id: branchId, company_id: companyB, name: "Fremd", unit: "Stück", active: true }] }))).rejects.toThrow("Unternehmenszuordnung");
    await expect(loadAdminCompany(companyA, client({ company: { id: companyA, name: "Alt" }, branches: [], readings: [] }))).rejects.toThrow();
  });
});
