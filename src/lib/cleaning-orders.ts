import { overviewRows } from "./job-orders";
import { summarize, type Job } from "./jobs";

export function cleaningOrderReport(jobs: Job[]) {
  const rows = overviewRows(jobs, false)
    .map((order) => {
      let personnel = 0,
        material = 0,
        variance = 0,
        actualCount = 0;
      for (const visit of order.visits) {
        const cost = summarize(visit.actual ?? visit.plan);
        personnel += Math.round(cost.personnel * 100);
        material += Math.round(cost.material * 100);
        if (visit.actual) {
          actualCount++;
          variance +=
            Math.round(cost.material * 100) - Math.round(summarize(visit.plan).material * 100);
        }
      }
      const extra = Math.round(order.cost * 100) - personnel - material;
      return {
        ...order,
        personnel: personnel / 100,
        material: material / 100,
        extra: extra / 100,
        materialOverPlan: variance / 100,
        actualCount,
      };
    })
    .sort((a, b) => a.contribution - b.contribution || a.site.localeCompare(b.site, "de"));
  const sum = (field: "revenue" | "personnel" | "material" | "extra" | "contribution") =>
    rows.reduce((value, row) => value + Math.round(row[field] * 100), 0) / 100;
  return {
    rows,
    revenue: sum("revenue"),
    personnel: sum("personnel"),
    material: sum("material"),
    extra: sum("extra"),
    contribution: sum("contribution"),
    visits: jobs.length,
    actualCount: rows.reduce((n, r) => n + r.actualCount, 0),
  };
}
