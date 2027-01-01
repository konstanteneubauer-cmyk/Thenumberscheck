import { summarize, type Job } from "./jobs";

export function orderKey(job: Job) {
  return job.series?.orderId ?? job.series?.id ?? job.id;
}

export function overviewRows(jobs: Job[], daily: boolean) {
  const groups = new Map<string, Job[]>();
  for (const job of jobs) {
    const key = daily ? job.id : orderKey(job);
    const group = groups.get(key);
    if (group) group.push(job);
    else groups.set(key, [job]);
  }
  return Array.from(groups, ([id, visits]) => {
    visits.sort((a, b) => a.date.localeCompare(b.date));
    const job = visits[0]!;
    let hours = 0,
      revenue = 0,
      cost = 0;
    for (const item of visits) {
      const value = item.actual ?? item.plan;
      const total = summarize(value);
      hours += Math.round(total.hours * 100);
      cost += Math.round(total.cost * 100);
      revenue += Math.round(value.revenue * 100);
    }
    const contribution = revenue - cost;
    return {
      id,
      job,
      visits,
      site: job.site,
      hours: hours / 100,
      revenue: revenue / 100,
      cost: cost / 100,
      contribution: contribution / 100,
      perHour: hours
        ? (Math.sign(contribution) * Math.round((Math.abs(contribution) * 100) / hours)) / 100
        : 0,
    };
  });
}
