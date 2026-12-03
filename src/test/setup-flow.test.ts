import { describe, expect, it } from "vitest";
import { companySchema } from "../lib/demo";
import { defaultMetrics, denominatorsFor, getSetupSummary, resolveSetup, validateBranches, validateMetrics, type BranchStore } from "../lib/setup";

describe("local first company setup", () => {
  const company = companySchema.parse({name:"Restaurantkette",industry:"Restaurant / Gastronomie",branches:"2",regional:false});
  const branches: BranchStore = { otherLabel:"", branches:[
    {id:"r1",name:"Restaurant A",city:"Thale",area:"230",counts:{seats:"48"}},
    {id:"r2",name:"Restaurant B",city:"Quedlinburg",area:"310",counts:{seats:"75"}},
  ]};
  it("uses seats for restaurants and extra headcounts only for relevant industries", () => {
    expect(denominatorsFor("Restaurant / Gastronomie").map(v=>v.key)).toEqual(["seats","staff"]);
    expect(denominatorsFor("Kindergarten / Kita").map(v=>v.key)).toEqual(["children","staff"]);
  });
  it("does not create fictive reporting when branches are registered", () => {
    expect(getSetupSummary(branches)).toEqual({total:2,complete:0,missing:2,flagged:0});
  });
  it("enforces required branch details before completing the setup", () => {
    expect(validateBranches(branches,company.industry)).toEqual({});
    expect(resolveSetup(company,branches,defaultMetrics(company.industry),true).status).toBe("complete");
    const broken = { ...branches, branches:[{...branches.branches[0]!,area:"0"}] };
    expect(resolveSetup(company,broken,defaultMetrics(company.industry),true).status).toBe("incomplete");
  });
  it("requires a selected metric group", () => {
    const metrics = defaultMetrics(company.industry);
    expect(validateMetrics(metrics)).toBeNull();
    expect(validateMetrics({...metrics, groups:{strom:false,wasser:false,betriebsmittel:false,zusatz:false}})).not.toBeNull();
  });
});
