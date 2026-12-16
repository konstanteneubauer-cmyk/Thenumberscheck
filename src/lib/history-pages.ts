import { loadSiteReadings, type HistoryCursor, type SiteReading } from "./company-readings";
import { readingInstant } from "./reading-time";
import type { ReadingType } from "./reader-workspace";

type Page = Awaited<ReturnType<typeof loadSiteReadings>>;

// A time correction can move a row across a keyset cursor while pages load.
// Never publish a mixed series or compute deltas after silently dropping a
// duplicate. Retry the whole read once, including any incremental summaries.
export async function scanSiteHistory<T>(
  site: string,
  type: ReadingType,
  signal: AbortSignal,
  begin: () => {
    add: (page: Page) => void;
    done?: (next: HistoryCursor) => boolean;
    result: () => T;
  },
) {
  for (let attempt = 0; attempt < 2; attempt++) {
    const scan = begin();
    const seen = new Set<string>();
    let cursor: HistoryCursor | null = null;
    for (;;) {
      signal.throwIfAborted();
      const page: Page = scan.done
        ? await loadSiteReadings(site, cursor, type, "recent")
        : await loadSiteReadings(site, cursor, type);
      const first = page.readings[0];
      if (
        (cursor?.expected &&
          (first?.id !== cursor.expected.id ||
            first.recorded_at !== cursor.expected.recorded_at)) ||
        page.readings.some((r) => seen.has(r.id))
      )
        break;
      scan.add(page);
      cursor = page.next;
      if (!cursor || scan.done?.(cursor)) return scan.result();
      for (const row of page.readings) seen.add(row.id);
    }
  }
  throw new Error("Der Verlauf wurde während des Ladens geändert. Bitte erneut laden.");
}

export function loadSiteHistory(site: string, type: ReadingType, signal: AbortSignal) {
  return scanSiteHistory(site, type, signal, () => {
    const rows: SiteReading[] = [];
    return {
      add: ({ readings }) => rows.push(...readings),
      // Stable sort preserves descending ID order on identical instants.
      result: () =>
        rows.sort((a, b) => readingInstant(b.recorded_at) - readingInstant(a.recorded_at)),
    };
  });
}
