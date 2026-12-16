export const setupConflict =
  "Die Einstellungen wurden zwischenzeitlich geändert. Bitte laden Sie die Seite neu.";

// Do not turn registered locations outside a single response into unnamed
// drafts. The final ID sort keeps ties stable across page boundaries.
export async function setupRows<T extends { id: string }>(
  page: (start: number, end: number) => PromiseLike<{ data: T[] | null; error: unknown }>,
  failure: string,
) {
  const size = 500;
  const rows: T[] = [];
  const seen = new Set<string>();
  for (let offset = 0; ; offset += size) {
    const { data, error } = await page(offset, offset + size - 1);
    if (error || !data) throw new Error(failure);
    for (const row of data) {
      if (seen.has(row.id)) throw new Error(setupConflict);
      seen.add(row.id);
      rows.push(row);
    }
    if (data.length < size) return rows;
  }
}
