import { describe, expect, it } from "vitest";
import {
  mergeMaterialsIntoMetrics,
  mergePersistedAndDraftBranches,
  parseCapacityCounts,
  resolveInitialCompanySetup,
  serializeCapacityCounts,
  validateCompanyStep1,
} from "@/lib/company-setup";

describe("company-setup (zentrale Einrichtung pro Unternehmen)", () => {
  it("starts an uninitialized company like Athos at step 1 with pre-filled name and no demo data", () => {
    const state = resolveInitialCompanySetup(
      { id: "be3ed6bf-d4f0-4577-b088-35b598dee2f7", name: "Athos" },
      null,
      [],
      [],
    );

    expect(state.setupCompleted).toBe(false);
    expect(state.currentStep).toBe(1);
    expect(state.companyName).toBe("Athos");
    expect(state.industry).toBe("");
    expect(state.plannedBranchCount).toBeNull();
    expect(state.useRegionalManagers).toBe(false);
    expect(state.useBranchManagers).toBe(false);
    expect(state.branches).toEqual([]);
  });

  it("preserves pre-existing companies that already have branches and materials without a setup row", () => {
    const state = resolveInitialCompanySetup(
      { id: "c-legacy", name: "Altbestand GmbH" },
      null,
      [
        {
          id: "b-1",
          company_id: "c-legacy",
          name: "Stammhaus",
          city: "Berlin",
          area_sqm: 320,
          capacity_counts: { seats: 85 },
        },
      ],
      [{ id: "m-1", company_id: "c-legacy", name: "Servietten", unit: "Pakete", active: true }],
    );

    expect(state.setupCompleted).toBe(true);
    expect(state.branches).toHaveLength(1);
    expect(state.branches[0]?.persisted).toBe(true);
    expect(state.branches[0]?.name).toBe("Stammhaus");
    expect(state.branches[0]?.counts).toEqual({ seats: "85" });
    expect(state.metrics?.items.some((i) => i.materialId === "m-1" && i.name === "Servietten")).toBe(true);
  });

  it("resumes an in-progress company setup at its saved step with saved drafts", () => {
    const state = resolveInitialCompanySetup(
      { id: "c-athos", name: "Athos" },
      {
        company_id: "c-athos",
        industry: "Restaurant / Gastronomie",
        planned_branch_count: 2,
        use_regional_managers: true,
        use_branch_managers: true,
        other_capacity_label: "",
        branch_drafts: [
          { id: "draft-1", name: "Athos Mitte", city: "Erfurt", area: "210", counts: { seats: "90" } },
        ],
        metric_config: null,
        current_step: 2,
        setup_completed: false,
      },
      [],
      [],
    );

    expect(state.setupCompleted).toBe(false);
    expect(state.currentStep).toBe(2);
    expect(state.industry).toBe("Restaurant / Gastronomie");
    expect(state.useRegionalManagers).toBe(true);
    expect(state.useBranchManagers).toBe(true);
    expect(state.branches).toHaveLength(2);
    expect(state.branches[0]?.name).toBe("Athos Mitte");
    expect(state.branches[0]?.counts).toEqual({ seats: "90" });
    expect(state.branches[1]?.name).toBe("");
  });

  it("defaults the old management preset to zero and no without resetting saved choices", () => {
    const company = { id: "c-1", name: "Firma" };
    const setup = {
      company_id: company.id, industry: "Restaurant / Gastronomie", planned_branch_count: 3,
      use_regional_managers: true, use_branch_managers: true, other_capacity_label: "",
      branch_drafts: [], metric_config: null, current_step: 3, setup_completed: true,
    };
    const initial = resolveInitialCompanySetup(company, setup, [], []);
    expect(initial.regions).toEqual([]);
    expect(initial.useRegionalManagers).toBe(false);
    expect(initial.useBranchManagers).toBe(false);
    expect(initial.branches).toHaveLength(3);

    const direct = resolveInitialCompanySetup(company, { ...setup, use_regional_managers: false }, [], []);
    expect(direct.useBranchManagers).toBe(true);
    expect(direct.regions).toEqual([]);

    const regions = [{ name: "Harz", branchIds: ["b-1"] }];
    const saved = resolveInitialCompanySetup(company, {
      ...setup, branch_drafts: { drafts: [{ id: "b-1", name: "West" }], regions },
    }, [], []);
    expect(saved.regions).toEqual(regions);
    expect(saved.useRegionalManagers).toBe(true);
    expect(saved.useBranchManagers).toBe(true);
  });

  it("adjusts branch count from 3 to 2 by trimming only empty unsaved drafts while preserving filled and persisted branches", () => {
    const merged = mergePersistedAndDraftBranches(
      [
        {
          id: "db-1",
          company_id: "c-1",
          name: "Standort Nord",
          city: "Halle",
          area_sqm: 400,
          capacity_counts: { seats: 60 },
        },
      ],
      [
        { id: "draft-filled", persisted: false, name: "Standort Süd", city: "Leipzig", area: "300", counts: { seats: "50" } },
        { id: "draft-empty", persisted: false, name: "", city: "", area: "", counts: {} },
      ],
      2,
    );

    expect(merged).toHaveLength(2);
    expect(merged[0]?.id).toBe("db-1");
    expect(merged[0]?.persisted).toBe(true);
    expect(merged[1]?.id).toBe("draft-filled");
    expect(merged[1]?.name).toBe("Standort Süd");
  });

  it("parses and serializes branch-specific capacity counts for Kita and Restaurant", () => {
    expect(parseCapacityCounts({ children: 64, staff: 12 })).toEqual({ children: "64", staff: "12" });
    expect(serializeCapacityCounts({ children: "64", staff: "12" }, "Kindergarten / Kita")).toEqual({
      children: 64,
      staff: 12,
    });
    expect(serializeCapacityCounts({ seats: "110" }, "Restaurant / Gastronomie")).toEqual({ seats: 110 });
  });

  it("preserves existing DB materials and binds materialId without duplicating defaults", () => {
    const config = mergeMaterialsIntoMetrics("Restaurant / Gastronomie", null, [
      { id: "mat-serv", company_id: "c-1", name: "Servietten", unit: "Pakete", active: false },
      { id: "mat-custom", company_id: "c-1", name: "Tischdecken", unit: "Stück", active: true },
    ]);

    const servietten = config.items.filter((i) => i.name === "Servietten");
    expect(servietten).toHaveLength(1);
    expect(servietten[0]?.materialId).toBe("mat-serv");
    expect(servietten[0]?.active).toBe(false);

    const custom = config.items.find((i) => i.materialId === "mat-custom");
    expect(custom?.name).toBe("Tischdecken");
    expect(custom?.unit).toBe("Stück");
    expect(custom?.active).toBe(true);
  });

  it("validates step 1 company inputs strictly", () => {
    const errors = validateCompanyStep1({ name: "A", industry: "", branches: "0" });
    expect(errors.name).toBeTruthy();
    expect(errors.industry).toBeTruthy();
    expect(errors.branches).toBeTruthy();

    expect(
      validateCompanyStep1({
        name: "Athos",
        industry: "Restaurant / Gastronomie",
        branches: "2",
      }),
    ).toEqual({});
  });
});
