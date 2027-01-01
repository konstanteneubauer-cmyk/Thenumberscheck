import { useState } from "react";
import { CalendarOff, Pencil } from "lucide-react";
import { Button } from "@/components/ui/button";
import { displayDay, seriesDays, type OrderSchedule } from "@/lib/jobs";

type Props = {
  schedules: OrderSchedule[];
  today: string;
  month: string;
  busy: boolean;
  onEdit: (schedule: OrderSchedule, from: string) => void;
  onStop: (schedule: OrderSchedule, from: string) => Promise<void>;
};

export function OrderActions({ schedules, today, month, busy, onEdit, onStop }: Props) {
  const [mode, setMode] = useState<"change" | "stop" | null>(null);
  const first = schedules[0];
  const minimum = first && first.start > today ? first.start : today;
  const [from, setFrom] = useState(month + "-01" > minimum ? month + "-01" : minimum);
  const [error, setError] = useState("");
  const source = schedules.find((s) => s.start <= from && (!s.end || s.end >= from));
  if (!first || !schedules.some((s) => !s.end || s.end >= today) || month < today.slice(0, 7))
    return null;
  const valid = !!source && from >= minimum && /^\d{4}-\d{2}-\d{2}$/.test(from);
  if (!mode)
    return (
      <div className="jobs-actions">
        <Button variant="gold" disabled={busy} onClick={() => setMode("change")}>
          <Pencil />
          Auftrag bearbeiten
        </Button>
        <Button variant="outline" disabled={busy} onClick={() => setMode("stop")}>
          <CalendarOff />
          Auftrag beenden
        </Button>
      </div>
    );
  return (
    <section className="jobs-order-change">
      <h3>{mode === "change" ? "Auftrag bearbeiten" : "Auftrag beenden"}</h3>
      <label>
        {mode === "change" ? "Änderung gültig ab" : "Keine Einsätze mehr ab"}
        <input
          type="date"
          min={minimum}
          max="9999-12-31"
          value={from}
          disabled={busy}
          onChange={(event) => {
            setFrom(event.target.value);
            setError("");
          }}
        />
      </label>
      {valid &&
        source &&
        (mode === "change" ? (
          <p>
            {source.site} · {seriesDays(source.weekMask)}
          </p>
        ) : (
          <p>Ab dem {displayDay(from)} entfallen alle offenen Termine dieses Auftrags.</p>
        ))}
      {!valid && (
        <p className="field-error">
          Bitte ein Datum ab heute innerhalb der Auftragslaufzeit wählen.
        </p>
      )}
      {error && (
        <p role="alert" className="field-error">
          {error}
        </p>
      )}
      <div className="jobs-actions">
        <Button
          variant="outline"
          disabled={busy}
          onClick={() => {
            setMode(null);
            setError("");
          }}
        >
          Abbrechen
        </Button>
        <Button
          variant="gold"
          disabled={busy || !valid}
          onClick={async () => {
            if (!valid || !source) return;
            if (mode === "change") return onEdit(source, from);
            try {
              await onStop(source, from);
              setMode(null);
            } catch (reason) {
              setError(
                reason instanceof Error
                  ? reason.message
                  : "Der Auftrag konnte nicht beendet werden.",
              );
            }
          }}
        >
          {mode === "change" ? "Weiter" : "Auftragsende speichern"}
        </Button>
      </div>
    </section>
  );
}
