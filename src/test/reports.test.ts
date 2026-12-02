import { beforeEach, describe, expect, it } from "vitest";
import { activeItems, emptyReport, loadReport, loadReports, monthLabel, previousReadings, reportsForBranch, saveReport, validateReport } from "../lib/reports";
import { defaultMetrics, type MetricConfig } from "../lib/setup";

describe("Standorterfassung – ausschließlich lokale Meldungen", () => {
  let metrics: MetricConfig;
  beforeEach(() => {
    localStorage.clear();
    metrics = defaultMetrics("Kindergarten / Kita");
  });
  const base = (branchId="kita1",month="2026-10") => ({
    ...emptyReport(branchId,month), water:"120,5",electricity:"2000",
    quantities:{"betriebsmittel-toilettenpapier":"4","betriebsmittel-papierhandtücher":"3",
      "betriebsmittel-reinigungsmittel":"2,5","zusatz-windeln":"10"},notes:"Test",
  });
  it("uses only the selected company's active items", () => {
    expect(activeItems(metrics).map(x=>x.name)).toEqual(["Toilettenpapier","Papierhandtücher","Reinigungsmittel","Windeln"]);
    metrics.groups.zusatz=false;
    expect(activeItems(metrics).map(x=>x.name)).not.toContain("Windeln");
  });
  it("permits zero and decimals for liters, but not fractional packs or rolls", () => {
    expect(validateReport(base(),metrics)).toEqual({});
    const invalid={...base(),quantities:{...base().quantities,"zusatz-windeln":"1,5"}};
    expect(validateReport(invalid,metrics)["zusatz-windeln"]).toContain("ganze");
    const zero={...base(),quantities:{...base().quantities,"zusatz-windeln":"0"}};
    expect(validateReport(zero,metrics)).toEqual({});
  });
  it("preserves drafts and prevents edits to submitted reports", () => {
    const draft=base();
    expect(saveReport(draft,"draft")).toBe(true);
    expect(loadReport("kita1","2026-10")?.status).toBe("draft");
    expect(saveReport(draft,"submitted")).toBe(true);
    expect(loadReport("kita1","2026-10")?.status).toBe("submitted");
    expect(saveReport({...draft,water:"999"},"draft")).toBe(false);
    expect(loadReport("kita1","2026-10")?.water).toBe("120,5");
  });
  it("keeps reports of different branches and months apart", () => {
    saveReport(base("kita1","2026-10"),"submitted");
    saveReport(base("kita2","2026-10"),"submitted");
    saveReport(base("kita1","2026-11"),"draft");
    expect(reportsForBranch("kita1").map(x=>x.month)).toEqual(["2026-11","2026-10"]);
    expect(reportsForBranch("kita2").length).toBe(1);
    expect(loadReports().length).toBe(3);
  });
  it("uses only prior submitted meter readings and catches decreasing values", () => {
    saveReport(base("kita1","2026-09"),"submitted");
    const previous=previousReadings(loadReports(),"kita1","2026-10");
    expect(previous).toEqual({water:"120,5",electricity:"2000"});
    expect(validateReport({...base(),water:"119"},metrics,previous)["water"]).toContain("kleiner");
    expect(previousReadings(loadReports(),"kita2","2026-10")["water"]).toBeNull();
  });
  it("formats month labels for German", () => {
    expect(monthLabel("2026-11")).toContain("November");
  });
});
