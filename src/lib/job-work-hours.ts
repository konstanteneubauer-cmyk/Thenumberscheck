import { supabase } from "@/integrations/supabase/client";
import type { Job, WorkHourWarning } from "./jobs";

export type WorkHoursDraft = {
  start: string;
  end: string | null;
  weekMask: number;
  monthDays?: number[];
  region: string | null;
  excludeJob?: string;
  excludeSeries?: string;
  labor: { employeeId: string; hours: number }[];
};

export async function fetchWorkHourWarnings(
  companyId: string,
  draft: WorkHoursDraft,
  signal: AbortSignal,
) {
  type PreviewClient = {
    rpc(
      name: "tnc_job_hours_preview",
      args: { p_company_id: string; p_draft: WorkHoursDraft },
    ): {
      abortSignal(
        signal: AbortSignal,
      ): PromiseLike<{ data: WorkHourWarning[] | null; error: unknown }>;
    };
  };
  const client = supabase as unknown as PreviewClient;
  const { data, error } = await client
    .rpc("tnc_job_hours_preview", {
      p_company_id: companyId,
      p_draft: draft,
    })
    .abortSignal(signal);
  if (error || !Array.isArray(data))
    throw new Error("Weitere Einsätze konnten nicht geprüft werden.");
  return data;
}

// Convert to hundredths before adding, so an exact ten-hour day never warns on a rounding error.
export function knownDayWarnings(
  date: string,
  labor: { employeeId: string; hours: number; name: string }[],
  jobs: Job[],
  excludeJob?: string,
) {
  const others = new Map<string, number>();
  for (const job of jobs) {
    if (job.date !== date || job.id === excludeJob) continue;
    for (const row of (job.actual ?? job.plan).labor) {
      others.set(row.employeeId, (others.get(row.employeeId) ?? 0) + Math.round(row.hours * 100));
    }
  }
  return labor.flatMap(({ employeeId, name, hours }) => {
    const other = others.get(employeeId) ?? 0;
    const total = other + Math.round(hours * 100);
    return total > 1000
      ? [{ employeeId, name, date, hours, otherHours: other / 100, total: total / 100 }]
      : [];
  });
}
