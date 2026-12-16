import { useEffect, useState } from "react";
import { recentReceived } from "@/lib/live-reading";
import { readingNeighbors, type ReadingType } from "@/lib/reader-workspace";

type Snapshot<T> = { key: string; row: T | null; failed: boolean };

export function useLatestReading(
  branchId: string,
  type: ReadingType,
  material: string | null,
  iso: string,
  revision = 0,
) {
  return useReadingPoll(JSON.stringify([branchId, type, material, iso, revision]), loadLatest);
}

async function loadLatest(key: string) {
  const [branchId, type, material, iso] = JSON.parse(key);
  if (!iso) return null;
  return readingNeighbors(branchId, type, material, iso);
}

function loadRecent(key: string) {
  return recentReceived(JSON.parse(key));
}

export function useRecentReadings(branches: string[]) {
  return useReadingPoll(JSON.stringify(branches), loadRecent);
}

function useReadingPoll<T>(key: string, load: (key: string) => Promise<T>) {
  const [snapshot, setSnapshot] = useState<Snapshot<T>>();
  useEffect(() => {
    let active = true;
    let pending = false;
    async function refresh() {
      if (pending || document.hidden) return;
      pending = true;
      try {
        const row = await load(key);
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
  }, [key, load]);
  return snapshot?.key === key ? snapshot : undefined;
}
