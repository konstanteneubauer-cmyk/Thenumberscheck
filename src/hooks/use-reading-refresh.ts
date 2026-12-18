import { useEffect } from "react";
import { useQueryClient, type Query } from "@tanstack/react-query";
import { useAdminCompanyView } from "@/components/admin-company-view";
import { listenForReadingChanges } from "@/lib/reading-changes";

const scopedKeys = new Set([
  "comparison-settings", // Includes the earliest reading; enables queries after the first save.
  "comparison-readings",
  "dashboard-priorities",
  "savings-range",
  "site-readings",
  "reading-sites",
  "reader-history",
  "transfer-stocks",
]);

// One subscription covers the whole admin workspace, even while switching
// tabs. Regular customer views retain their page-level subscriptions.
export function useReadingRefresh(userId: string, companyId: string, workspace = false) {
  const inAdminView = !!useAdminCompanyView();
  const client = useQueryClient();
  useEffect(() => {
    if (inAdminView !== workspace || !userId || !companyId) return;
    const predicate = ({ queryKey: [kind, user, company, owner] }: Query) => {
      if (workspace && kind === "tnc-admin-company") return user === companyId;
      if (workspace && kind === "tnc-admin-team") return user === userId && company === companyId;
      if (kind === "savings-measures" && owner !== undefined && owner !== userId) return false;
      return kind === "stock-advice" || kind === "savings-measures"
        ? user === companyId
        : typeof kind === "string" &&
            scopedKeys.has(kind) &&
            user === userId &&
            company === companyId;
    };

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
      next = Date.now() + (workspace ? 500 : 1500);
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
      if (queued || workspace) schedule();
    };
    const stop = listenForReadingChanges(schedule, companyId, workspace ? schedule : undefined);
    window.addEventListener("online", resume);
    document.addEventListener("visibilitychange", resume);
    return () => {
      active = false;
      window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", resume);
      window.removeEventListener("online", resume);
      stop?.();
    };
  }, [client, companyId, userId, inAdminView, workspace]);
}
