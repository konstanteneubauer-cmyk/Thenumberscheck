import { countedUnit } from "@/lib/material-unit";
import { useRecentReadings } from "./use-latest-reading";

export function RecentReadings({ branches }: { branches: { id: string; name: string }[] }) {
  const snapshot = useRecentReadings(branches.map(branch => branch.id));
  if (snapshot?.failed) return <p>Letzte Ablesungen momentan nicht abrufbar.</p>;
  if (!snapshot?.row?.length) return null;
  return <section className="my-4" aria-label="Zuletzt eingegangen">
    <h3 className="font-heading font-semibold">Zuletzt eingegangen</h3>
    <ul className="mt-2 space-y-1">
      {snapshot.row.map(row => <li key={row.id}>
        {branches.length > 1 && <>{branches.find(branch => branch.id === row.branch_id)?.name} · </>}
        {row.reading_type === "strom" ? "Strom" : row.reading_type === "wasser" ? "Wasser" : row.materials?.name || "Lagerbestand"}
        {" · "}<strong>{Number(row.value).toLocaleString("de-DE")} {countedUnit(Number(row.value), row.unit)}</strong>
        {" · "}{new Date(row.recorded_at).toLocaleString("de-DE", { dateStyle: "short", timeStyle: "short" })}
      </li>)}
    </ul>
  </section>;
}
