import type { SiteReading } from "./company-readings";
import { scanSiteHistory } from "./history-pages";
import { firstHistoryMonth } from "./history-window";
import { readingMillis } from "./reading-time";
import { savingsDay } from "./savings";
import { stockSummary } from "./stock-advice";

export async function latestStock(site: string, ids: string[], today: string, signal: AbortSignal) {
  const earliest = firstHistoryMonth(today.slice(0, 7)) + "-01";
  const wanted = new Set(ids);
  if (!wanted.size) return stockSummary<SiteReading>(today).snapshot();
  const now = new Date();
  const through = today === savingsDay(now) ? now.getTime() : Infinity;
  return scanSiteHistory(site, "betriebsmittel", signal, () => {
    const items = stockSummary<SiteReading>(today);
    return {
      add({ readings }) {
        for (const reading of readings) {
          if (!reading.material_id || !wanted.has(reading.material_id)) continue;
          const time = readingMillis(reading.recorded_at);
          if (!Number.isFinite(time) || time > through) continue;
          const day = savingsDay(new Date(time));
          if (day >= earliest && day <= today) items.add(reading);
        }
      },
      done: (cursor) =>
        savingsDay(new Date(cursor.recorded_at)) < earliest ||
        items.complete(wanted, readingMillis(cursor.recorded_at)),
      result: items.snapshot,
    };
  });
}
