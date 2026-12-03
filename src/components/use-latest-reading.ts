import { useEffect, useState } from "react";
import { latestReceived } from "@/lib/live-reading";
import type { ReadingType } from "@/lib/reader-workspace";

type Snapshot = { key: string; row: Awaited<ReturnType<typeof latestReceived>>; failed: boolean };

export function useLatestReading(branches: string[], type?: ReadingType, material?: string | null) {
  const ids = JSON.stringify(branches);
  const key = JSON.stringify([ids, type, material]);
  const [snapshot, setSnapshot] = useState<Snapshot>();
  useEffect(() => {
    let active = true;
    let pending = false;
    async function refresh() {
      if (pending || document.hidden) return;
      pending = true;
      try {
        const row = await latestReceived(JSON.parse(ids), type, material);
        if (active) setSnapshot({ key, row, failed: false });
      } catch {
        if (active) setSnapshot({ key, row: null, failed: true });
      } finally {
        pending = false;
      }
    }
    void refresh();
    const timer = window.setInterval(refresh, 2000);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      active = false;
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [ids, type, material, key]);
  return snapshot?.key === key ? snapshot : undefined;
}
