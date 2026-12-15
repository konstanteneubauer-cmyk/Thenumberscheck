import { Fragment, useState } from "react";
import { CalendarCheck, Check, ChevronRight, Clock3, Minus } from "lucide-react";
import type { weeklyReadings } from "@/lib/weekly-readings";
import { dateLabel } from "./savings-ui";
import "./weekly-reading-status.css";

type Summary = ReturnType<typeof weeklyReadings>;

function displayDay(day: string) {
  const weekday = new Date(day + "T00:00:00Z").getUTCDay();
  return ["So.", "Mo.", "Di.", "Mi.", "Do.", "Fr.", "Sa."][weekday] + ", " + dateLabel(day);
}

function Meter({ label, read, review }: { label: string; read: boolean | null; review: boolean }) {
  const state = read === null ? "Nicht erforderlich" : read ? "Erfasst" : "Offen";
  return (
    <td className="weekly-meter">
      <span className="weekly-caption" aria-hidden="true">
        {label}
      </span>
      <span className="sr-only">{review ? label + " prüfen" : state}</span>
      {review ? (
        <StatusIcon status="Prüfen" />
      ) : read ? (
        <span className="weekly-dot weekly-done" aria-hidden="true">
          <Check />
        </span>
      ) : (
        <Minus aria-hidden="true" className="weekly-dash" />
      )}
    </td>
  );
}

function StatusIcon({ status }: { status: Summary["rows"][number]["status"] }) {
  if (status === "Vollständig")
    return (
      <span aria-hidden="true" className="weekly-dot weekly-done">
        <Check />
      </span>
    );
  if (status === "Teilweise")
    return (
      <span aria-hidden="true" className="weekly-dot weekly-partial">
        <Minus />
      </span>
    );
  if (status === "Überfällig" || status === "Prüfen")
    return (
      <span aria-hidden="true" className="weekly-dot weekly-late">
        !
      </span>
    );
  return <Clock3 aria-hidden="true" className="weekly-clock" />;
}

export function WeeklyReadingStatus({
  summary: { due, total, rows },
  today,
  selected,
  onSelect,
}: {
  summary: Summary;
  today: string;
  selected: string;
  onSelect: (id: string) => void;
}) {
  const [expanded, setExpanded] = useState("");
  return (
    <section className="sp-panel weekly-panel" aria-labelledby="weekly-title">
      <div className="sp-bar">
        <CalendarCheck aria-hidden="true" />
        <h2 id="weekly-title">Ablesungen und Bestände</h2>
        <span className="weekly-period">
          <span>
            Ablesetag <time dateTime={due}>{displayDay(due)}</time>
          </span>
          <span>
            Stand <time dateTime={today}>{displayDay(today)}</time>
          </span>
        </span>
      </div>
      <div className="weekly-scroll">
        <table aria-labelledby="weekly-title">
          <thead>
            <tr>
              <th scope="col">Standort</th>
              <th scope="col">Strom</th>
              <th scope="col">Wasser</th>
              <th scope="col">Betriebsmittel</th>
              <th scope="col">Status</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => {
              const active = selected === row.id;
              const open = active && expanded === row.id && row.missing.length > 0;
              return (
                <Fragment key={row.id}>
                  <tr className="weekly-row" data-selected={active}>
                    <th scope="row">
                      <button
                        type="button"
                        aria-pressed={active}
                        aria-expanded={row.missing.length ? open : undefined}
                        onClick={() => {
                          onSelect(row.id);
                          setExpanded(open || !row.missing.length ? "" : row.id);
                        }}
                      >
                        {row.name}
                      </button>
                    </th>
                    <Meter label="Strom" read={row.strom} review={row.review.strom} />
                    <Meter label="Wasser" read={row.wasser} review={row.review.wasser} />
                    <td className="weekly-count">
                      <span className="weekly-caption" aria-hidden="true">
                        Betriebsmittel
                      </span>
                      {row.review.stocks && <span className="sr-only">Betriebsmittel prüfen</span>}
                      {total ? row.counted + " von " + total : "–"}
                    </td>
                    <td className="weekly-status">
                      <span>
                        <StatusIcon status={row.status} />
                        {row.status}
                        <ChevronRight className="weekly-chevron" aria-hidden="true" />
                      </span>
                    </td>
                  </tr>
                  {open && (
                    <tr className="weekly-missing">
                      <td colSpan={5}>
                        <strong>Noch offen für {row.name}</strong> · {row.missing.join(", ")}
                      </td>
                    </tr>
                  )}
                </Fragment>
              );
            })}
          </tbody>
        </table>
      </div>
    </section>
  );
}
