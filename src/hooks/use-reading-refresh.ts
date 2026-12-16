import { useEffect } from "react";
import { useQueryClient, type Query } from "@tanstack/react-query";
import { listenForReadingChanges } from "@/lib/reading-changes";

const scopedKeys = new Set([
  "comparison-settings", // Includes the earliest reading; enables queries after the first save.
  "comparison-readings",
  "dashboard-priorities",
  "savings-range",
  "site-readings",
  "reader-history",
  "transfer-stocks",
]);

export function useReadingRefresh(userId: string, companyId: string) {
  const client = useQueryClient();
  useEffect(() => {
    const predicate = ({ queryKey: [kind, user, company] }: Query) =>
      kind === "stock-advice" || kind === "savings-measures"
        ? user === companyId
        : typeof kind === "string" &&
          scopedKeys.has(kind) &&
          user === userId &&
          company === companyId;

    let active = true;
    let queued = false;
    let loading = false;
    let timer: number | undefined;
    let next = 0;
    async function reload() {
      timer = undefined;
      if (!active || document.hidden) return;
      queued = false;
      loading = true;
      next = Date.now() + 1500;
      try {
        // React Query otherwise reuses a still-pending initial request, even
        // if it was started before the first reading was committed.
        await client.cancelQueries({ predicate, type: "active" });
        if (active) await client.invalidateQueries({ predicate });
      } finally {
        loading = false;
        if (queued) schedule();
      }
    }
    function schedule() {
      if (!active) return;
      queued = true;
      // Coalesce bursts without letting continuous arrivals postpone refresh.
      if (document.hidden || timer !== undefined || loading) return;
      timer = window.setTimeout(reload, Math.max(100, next - Date.now()));
    }
    const resume = () => {
      if (queued) schedule();
    };
    const stop = listenForReadingChanges(schedule, companyId);
    document.addEventListener("visibilitychange", resume);
    return () => {
      active = false;
      window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", resume);
      stop?.();
    };
  }, [client, companyId, userId]);
}
