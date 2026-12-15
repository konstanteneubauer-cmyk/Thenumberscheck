import { loadSiteReadings, type HistoryCursor, type SiteReading } from "./company-readings";
import { firstHistoryMonth } from "./history-window";
import { savingsDay } from "./savings";
import { recordLevel, type StockLevel } from "./stock-levels";

export async function latestStock(site: string, ids: string[], today: string, signal: AbortSignal) {
  const earliest = firstHistoryMonth(today.slice(0, 7)) + "-01";
  const wanted = new Set(ids);
  const items = new Map<string, StockLevel<SiteReading>>();
  if (!wanted.size) return items;
  let cursor: HistoryCursor | null = null;
  do {
    signal.throwIfAborted();
    const page = await loadSiteReadings(site, cursor, "betriebsmittel");
    for (const reading of page.readings) {
      const day = savingsDay(new Date(reading.recorded_at));
      if (reading.material_id && wanted.has(reading.material_id) && day >= earliest && day <= today)
        recordLevel(items, reading.material_id, reading);
    }
    cursor = page.next;
    if (cursor && savingsDay(new Date(cursor.recorded_at)) < earliest) break;
    // Pages are newest first. Even the last requested article can have a
    // conflicting twin on the following page at the cursor's exact instant.
    if (cursor && items.size === wanted.size) {
      const boundary = Date.parse(cursor.recorded_at);
      if ([...items.values()].every((level) => level.time > boundary)) break;
    }
  } while (cursor);
  return items;
}
