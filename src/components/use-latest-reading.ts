import { useEffect, useState } from "react";
import { latestReceived, recentReceived } from "@/lib/live-reading";
import type { ReadingType } from "@/lib/reader-workspace";

type Snapshot<T> = { key: string; row: T | null; failed: boolean };

export function useLatestReading(branches: string[], type?: ReadingType, material?: string | null) {
  const ids = JSON.stringify(branches);
  const key = JSON.stringify([ids, type, material]);
  return useReadingPoll(key, loadLatest);
}

function loadLatest(key: string) {
  const [ids, type, material] = JSON.parse(key);
  return latestReceived(JSON.parse(ids), type, material);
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
