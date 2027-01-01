import { useCallback, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useAdminCompanyView } from "@/components/admin-company-view";
import { supabase } from "@/integrations/supabase/client";
import { calculateRate, type JobAction, type JobData } from "@/lib/jobs";

type JobsClient = {
  rpc: (
    fn: "tnc_jobs_workspace",
    args: {
      p_company_id: string;
      p_month: string | null;
      p_action: JobAction | null;
    },
  ) => PromiseLike<{ data: JobData | null; error: { code?: string; message: string } | null }>;
};

export async function fetchJobs(
  companyId: string,
  month: string | null,
  action: JobAction | null,
  client = supabase as unknown as JobsClient,
) {
  const { data, error } = await client.rpc("tnc_jobs_workspace", {
    p_company_id: companyId,
    p_month: month,
    p_action: action,
  });
  if (error) {
    if (error.code === "42501")
      throw new Error("Keine Berechtigung für Einsätze und Personalkosten.");
    if (error.code === "P0001") throw new Error(error.message);
    throw new Error(
      action
        ? "Speichern fehlgeschlagen. Bitte laden Sie die Daten erneut."
        : "Die Einsatzdaten konnten nicht geladen werden.",
    );
  }
  const expectedMonth =
    action?.kind === "series" || action?.kind === "plan" || action?.kind === "actual"
      ? action.job.date.slice(0, 7)
      : month;
  if (
    !data ||
    data.companyId !== companyId ||
    !Array.isArray(data.employees) ||
    !Array.isArray(data.jobs) ||
    data.jobs.some((j) => j.date.slice(0, 7) !== expectedMonth) ||
    (data.config
      ? calculateRate(data.config, data.calendar)?.rate !== data.rate
      : data.rate !== null)
  ) {
    throw new Error(
      "Die Einsatzdaten sind unvollständig oder dem falschen Unternehmen zugeordnet.",
    );
  }
  return data;
}

// Settings and team requests omit the job list. Personal data is never persisted in browser storage.
export function useJobs(companyId: string, month: string | null = null, refreshInterval?: number) {
  const view = useAdminCompanyView();
  const readOnly = !!view;
  const allowed = !view || (view.canReadJobs === true && view.companyId === companyId);
  const cache = useQueryClient();
  const busy = useRef(false);
  const [saving, setSaving] = useState(false);
  const query = useQuery({
    queryKey: view
      ? ["tnc-admin-jobs", view.userId, companyId, month]
      : ["tnc-jobs", companyId, month],
    enabled: allowed,
    queryFn: () => fetchJobs(companyId, month, null),
    refetchInterval: refreshInterval ?? (readOnly ? 15_000 : false),
    gcTime: 0,
    staleTime: 0,
    retry: false,
    refetchOnMount: "always",
    refetchOnWindowFocus: true,
  });
  const save = useCallback(
    async (action: JobAction) => {
      if (readOnly) throw new Error("Die Kundenansicht ist schreibgeschützt.");
      if (busy.current) throw new Error("Speichern läuft bereits.");
      busy.current = true;
      setSaving(true);
      try {
        const updated = await fetchJobs(companyId, month, action);
        const next =
          action.kind === "series" || action.kind === "plan" || action.kind === "actual"
            ? action.job.date.slice(0, 7)
            : month;
        await cache.cancelQueries({ queryKey: ["tnc-jobs", companyId] });
        if (next === month) cache.setQueryData(["tnc-jobs", companyId, month], updated);
        void cache.invalidateQueries({
          queryKey: ["tnc-jobs", companyId],
          predicate: (q) => q.queryKey[2] !== next,
        });
        return updated;
      } catch (e) {
        void cache.invalidateQueries({ queryKey: ["tnc-jobs", companyId] });
        throw e;
      } finally {
        busy.current = false;
        setSaving(false);
      }
    },
    [cache, companyId, month, readOnly],
  );
  return {
    data: allowed && !query.isError && query.isFetchedAfterMount ? query.data : undefined,
    loading: allowed && (query.isPending || (!query.isError && !query.isFetchedAfterMount)),
    error: allowed ? (query.error?.message ?? null) : "Keine Berechtigung für dieses Unternehmen.",
    reload: () => {
      if (allowed) void query.refetch();
    },
    saving,
    save,
  };
}
