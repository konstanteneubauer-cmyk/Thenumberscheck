import { readingZoneSuffix } from "@/lib/reading-time";
import { formatReadingValue } from "@/lib/reading-value";
import { useEffect, useRef } from "react";
import { countedUnit } from "@/lib/material-unit";
import { notifyReadingChange } from "@/lib/reading-changes";
import { useRecentReadings } from "./use-latest-reading";

function useReadingUpdates(branches: { id: string }[]) {
  const snapshot = useRecentReadings(branches.map((branch) => branch.id));
  const last = useRef<{ key: string; signature: string } | null>(null);
  useEffect(() => {
    if (!snapshot?.row) return;
    // Use the existing two-second poll as a change signal for other devices.
    // The full dashboard query, not this limited list, determines completeness.
    const signature = JSON.stringify(snapshot.row);
    if (last.current?.key === snapshot.key && last.current.signature !== signature) {
      notifyReadingChange();
    }
    last.current = { key: snapshot.key, signature };
  }, [snapshot]);
  return snapshot;
}

// Keep the fast cross-device refresh independent of the visible reader history.
export function ReadingChangeListener({ branches }: { branches: { id: string }[] }) {
  useReadingUpdates(branches);
  return null;
}

export function RecentReadings({ branches }: { branches: { id: string; name: string }[] }) {
  const snapshot = useReadingUpdates(branches);
  if (snapshot?.failed) return <p>Letzte Ablesungen momentan nicht abrufbar.</p>;
  if (!snapshot?.row?.length) return null;
  return (
    <section className="my-4" aria-label="Zuletzt eingegangen">
      <h3 className="font-heading font-semibold">Zuletzt eingegangen</h3>
      <ul className="mt-2 space-y-1">
        {snapshot.row.map((row) => (
          <li key={row.id}>
            {branches.length > 1 && (
              <>{branches.find((branch) => branch.id === row.branch_id)?.name} · </>
            )}
            {row.reading_type === "strom"
              ? "Strom"
              : row.reading_type === "wasser"
                ? "Wasser"
                : row.materials?.name || "Lagerbestand"}
            {" · "}
            <strong>
              {formatReadingValue(row.value)} {countedUnit(Number(row.value), row.unit)}
            </strong>
            {" · "}
            {new Date(row.recorded_at).toLocaleString("de-DE", {
              timeZone: "Europe/Berlin",
              dateStyle: "short",
              timeStyle: "short",
            })}
            {readingZoneSuffix(new Date(row.recorded_at))}
          </li>
        ))}
      </ul>
    </section>
  );
}
