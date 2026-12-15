import { loadSiteReadings, type HistoryCursor, type SiteReading } from "./company-readings";
import { firstHistoryMonth } from "./history-window";
import { savingsDay } from "./savings";
import { stockSummary } from "./stock-advice";

export async function latestStock(site: string, ids: string[], today: string, signal: AbortSignal) {
  const earliest = firstHistoryMonth(today.slice(0, 7)) + "-01";
  const wanted = new Set(ids);
  const items = stockSummary<SiteReading>(today);
  if (!wanted.size) return items.snapshot();
  let cursor: HistoryCursor | null = null;
  do {
    signal.throwIfAborted();
    const page = await loadSiteReadings(site, cursor, "betriebsmittel");
    for (const reading of page.readings) {
      const day = savingsDay(new Date(reading.recorded_at));
      if (reading.material_id && wanted.has(reading.material_id) && day >= earliest && day <= today)
        items.add(reading);
    }
    cursor = page.next;
    if (cursor && savingsDay(new Date(cursor.recorded_at)) < earliest) break;
    if (cursor && items.complete(wanted, Date.parse(cursor.recorded_at))) break;
  } while (cursor);
  return items.snapshot();
}
