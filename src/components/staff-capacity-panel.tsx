import { useStaffCapacity } from "@/hooks/use-staff-capacity";
import { useId, useRef, useState, type FormEvent } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { CalendarDays, ChevronDown, Pencil, UsersRound } from "lucide-react";
import { CompanyLink } from "./admin-company-view";
import { Button } from "./ui/button";
import { Input } from "./ui/input";
import { useJobs } from "@/hooks/use-jobs";
import { hoursLabel, money, parseNumber } from "@/lib/jobs";
import { monthName } from "@/lib/site-comparison";
import { capacitySummary, staffUtilization, type UtilizationRow } from "@/lib/staff-utilization";
import { staffCapacityData, type CapacityChange } from "@/lib/staff-capacity-data";
import "./staff-capacity.css";

type Props = {
  company: string;
  user: string;
  current: string;
  readOnly: boolean;
  reportMonth?: string;
};
const pct = new Intl.NumberFormat("de-DE", { maximumFractionDigits: 2 });
const differenceLabel = (d: number) =>
  d < 0
    ? "−" + hoursLabel(-d) + " frei"
    : d > 0
      ? "+" + hoursLabel(d) + " überplant"
      : "Voll verplant";

function PlanValues({
  row,
  month,
  onSave,
  onClose,
}: {
  row: UtilizationRow;
  month: string;
  onSave: (change: CapacityChange) => Promise<void>;
  onClose: () => void;
}) {
  const [hours, setHours] = useState(String(row.value?.hours ?? "").replace(".", ","));
  const [fixed, setFixed] = useState(String(row.value?.fixedCost ?? "").replace(".", ","));
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);
  const busy = useRef(false);
  async function submit(event: FormEvent) {
    event.preventDefault();
    if (busy.current) return;
    const h = parseNumber(hours),
      f = parseNumber(fixed);
    if (
      (hours.trim() && (h === null || h > 744)) ||
      (fixed.trim() && (f === null || f > 10000000))
    ) {
      setError(
        "Bitte gültige Monatsstunden (0–744) und Kosten ab 0 € mit höchstens zwei Nachkommastellen eingeben.",
      );
      return;
    }
    busy.current = true;
    setPending(true);
    setError("");
    try {
      await onSave({
        employeeId: row.person.id,
        version: row.value?.version ?? null,
        hours: h,
        fixedCost: f,
      });
      onClose();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Speichern fehlgeschlagen.");
    } finally {
      busy.current = false;
      setPending(false);
    }
  }
  return (
    <form className="sc-editor" onSubmit={submit}>
      <h3>Planwerte für {row.person.name}</h3>
      <p>
        Gültig ab {monthName(month)} bis zur nächsten Änderung. Leere Felder verwenden die Angaben
        aus dem Team, soweit vorhanden.
      </p>
      <div className="sc-fields">
        <label>
          Verfügbare Einsatzstunden pro Monat
          <Input
            autoFocus
            inputMode="decimal"
            value={hours}
            onChange={(e) => setHours(e.target.value)}
            placeholder={row.autoHours === null ? "z. B. 160" : hoursLabel(row.autoHours)}
          />
        </label>
        <label>
          Feste Personalkosten pro Monat (€)
          <Input
            inputMode="decimal"
            value={fixed}
            onChange={(e) => setFixed(e.target.value)}
            placeholder={row.autoCost === null ? "Optional" : money(row.autoCost)}
          />
        </label>
      </div>
      {error && <p role="alert">{error}</p>}
      <div className="sc-actions">
        <Button type="submit" variant="gold" disabled={pending}>
          {pending ? "Speichert …" : "Planwerte speichern"}
        </Button>
        <Button type="button" variant="branch" onClick={onClose} disabled={pending}>
          Abbrechen
        </Button>
      </div>
    </form>
  );
}

export function StaffCapacityPanel({ company, user, current, readOnly, reportMonth }: Props) {
  const [open, setOpen] = useState(false);
  const [selected, setSelected] = useState("");
  const month = reportMonth ?? (selected >= current ? selected : current);
  const historic = month < current;
  const [editing, setEditing] = useState<{ month: string; row: UtilizationRow } | null>(null);
  const [notice, setNotice] = useState("");
  const activeEdit = editing?.month === month ? editing.row : null;
  const id = useId();
  const jobs = useJobs(company, month, 30_000);
  const client = useQueryClient();
  const { query, queryKey } = useStaffCapacity(company, user, month);
  const error = jobs.error ?? (query.error instanceof Error ? query.error.message : null);
  const rows =
    !error && jobs.data && query.data ? staffUtilization(jobs.data, query.data, !historic) : null;
  const summary = capacitySummary(rows ?? []);
  const free = summary.free[0],
    over = summary.overloaded[0];
  const editValues = async (change: CapacityChange) => {
    if (readOnly) throw new Error("Die Kundenansicht ist schreibgeschützt.");
    const updated = await staffCapacityData(company, month, change).catch(async (reason) => {
      await client.invalidateQueries({ queryKey });
      throw reason;
    });
    await client.cancelQueries({ queryKey });
    client.setQueryData(queryKey, updated);
    void client.invalidateQueries({
      queryKey: ["staff-capacity", user, company],
      predicate: (q) => q.queryKey[3] !== month,
    });
    setNotice("Planwerte gespeichert.");
  };
  return (
    <section className={"sp-panel sc-panel" + (reportMonth ? " cs-team" : "")}>
      <h2>
        <button
          className="sc-trigger sp-bar"
          type="button"
          aria-expanded={open}
          aria-controls={id}
          onClick={() => setOpen(!open)}
        >
          <UsersRound aria-hidden="true" />
          <span>Auslastung der Mitarbeitenden</span>
          <small>
            {monthName(month)}
            {rows && (summary.freeHours > 0 || summary.excess > 0) && (
              <>
                {" "}
                · {hoursLabel(summary.freeHours)} frei · {hoursLabel(summary.excess)} überplant
              </>
            )}
          </small>
          <ChevronDown className="sc-chevron" aria-hidden="true" />
        </button>
      </h2>
      <div id={id} hidden={!open} className="sp-body sc-body">
        <div className="sc-tools">
          {!reportMonth && (
            <label>
              <CalendarDays size={18} /> Planmonat{" "}
              <Input
                type="month"
                aria-label="Planmonat"
                value={month}
                min={current}
                max="9999-12"
                disabled={!!activeEdit}
                onChange={(e) => {
                  const m = e.target.value;
                  if (/^\d{4}-(0[1-9]|1[0-2])$/.test(m) && m >= current) {
                    setSelected(m);
                    setNotice("");
                  }
                }}
              />
            </label>
          )}
          <CompanyLink
            className="sp-hint-link"
            to="/einsaetze"
            {...(reportMonth && { search: { monat: month } })}
          >
            Einsatzplanung öffnen
          </CompanyLink>
        </div>
        {error ? (
          <div role="alert">
            {error}{" "}
            <Button
              variant="branch"
              onClick={() => {
                jobs.reload();
                void query.refetch();
              }}
            >
              Erneut versuchen
            </Button>
          </div>
        ) : !rows ? (
          <p role="status">Einsatzplanung wird geladen …</p>
        ) : !rows.length && historic ? (
          <p>Für diesen Monat sind keine Personalstunden oder Planwerte hinterlegt.</p>
        ) : !rows.length ? (
          <p>
            Für die Einsatzplanung sind noch keine Mitarbeitenden hinterlegt.{" "}
            <CompanyLink className="sp-hint-link" to="/team">
              Team öffnen
            </CompanyLink>
          </p>
        ) : (
          <>
            {reportMonth &&
              (() => {
                const booked = rows.reduce((sum, r) => sum + r.booked, 0);
                const hours = rows.reduce((sum, r) => sum + (r.hours ?? 0), 0);
                const complete = rows.every((r) => r.hours !== null);
                return (
                  <p className="cs-team-total">
                    <b>{hoursLabel(booked)} verplant</b>
                    {complete && hours > 0 && (
                      <>
                        {" "}
                        von {hoursLabel(hours)} ·{" "}
                        <b>{pct.format((booked * 100) / hours)} % Teamauslastung</b>
                      </>
                    )}
                    {historic && <> · Historische Planstunden aus den Einsätzen</>}
                  </p>
                );
              })()}
            {!historic && (free || over) && (
              <div className="sc-advice">
                <strong>
                  {free && over
                    ? "Einsätze umverteilen"
                    : free
                      ? "Freie Stunden nutzen"
                      : "Überplanung prüfen"}
                </strong>
                {free && over ? (
                  <p>
                    Prüfen Sie, ob {free.person.name} bis zu{" "}
                    <b>{hoursLabel(Math.min(-free.difference!, over.difference!))}</b> von{" "}
                    {over.person.name} übernehmen kann. Einsatzzeiten, Einsatzort und Qualifikation
                    müssen passen.
                  </p>
                ) : over ? (
                  <p>
                    {over.person.name} ist um {hoursLabel(over.difference!)} überplant. Prüfen Sie
                    die Einsätze und mögliche Vertretungen.
                  </p>
                ) : free ? (
                  <p>
                    {free.person.name} hat {hoursLabel(-free.difference!)} frei. Prüfen Sie
                    zusätzliche Kundenaufträge oder verlagern Sie passende Einsätze.
                  </p>
                ) : null}
                {free && over && summary.freeHours > summary.excess && (
                  <p>
                    Nach einem vollständigen Ausgleich blieben im Team rechnerisch{" "}
                    {hoursLabel(summary.freeHours - summary.excess)} für zusätzliche Aufträge.
                  </p>
                )}
              </div>
            )}
            {summary.missing > 0 && (
              <p>
                Für{" "}
                {summary.missing === 1
                  ? "eine Person fehlen"
                  : summary.missing + " Personen fehlen"}{" "}
                die verfügbaren Monatsstunden.
              </p>
            )}
            <div className="sc-grid">
              {rows.map((r) => (
                <article className="sc-person" key={r.person.id}>
                  <div className="sc-name">
                    <h3>{r.person.name}</h3>
                    <span>
                      {[r.person.role, r.person.archived ? "Archiviert" : null]
                        .filter(Boolean)
                        .join(" · ")}
                    </span>
                  </div>
                  <div className="sc-capacity">
                    <span>Auslastung</span>
                    <strong>{r.percent === null ? "–" : pct.format(r.percent) + " %"}</strong>
                    <span
                      className={
                        "sc-status " +
                        (r.difference === 0
                          ? "sc-full"
                          : r.difference === null
                            ? ""
                            : reportMonth && r.difference < 0
                              ? "cs-free"
                              : "sc-gap")
                      }
                    >
                      {r.difference === null
                        ? r.person.archived
                          ? "Archiviert"
                          : "Planstunden fehlen"
                        : r.hours === 0 && r.booked === 0
                          ? "Keine Einsatzstunden verfügbar"
                          : differenceLabel(r.difference)}
                    </span>
                  </div>
                  <div className="sc-metric">
                    <span>Geplant / verfügbar</span>
                    <b>
                      {hoursLabel(r.booked)} / {r.hours === null ? "–" : hoursLabel(r.hours)}
                    </b>
                  </div>
                  <div className="sc-metric">
                    <span>Kosten je Einsatzstunde</span>
                    <b>
                      {!historic && r.person.rate !== null && r.person.pay?.mode !== "flat"
                        ? money(r.person.rate)
                        : "–"}
                    </b>
                  </div>
                  <div className="sc-metric">
                    <span>Unverplante Fixkosten</span>
                    <b>{r.idleCost === null ? "–" : money(r.idleCost)}</b>
                    {r.fixedCost !== null && <small>von {money(r.fixedCost)} im Monat</small>}
                  </div>
                  {!readOnly && !historic && !r.person.archived && (
                    <Button
                      variant="branch"
                      size="sm"
                      disabled={!!activeEdit}
                      aria-label={"Planwerte für " + r.person.name + " bearbeiten"}
                      onClick={() => {
                        setEditing({ month, row: r });
                        setNotice("");
                      }}
                    >
                      <Pencil /> Planwerte
                    </Button>
                  )}
                  {activeEdit?.person.id === r.person.id && (
                    <PlanValues
                      row={activeEdit}
                      month={month}
                      onClose={() => setEditing(null)}
                      onSave={editValues}
                    />
                  )}
                </article>
              ))}
            </div>
            <details className="sc-basis">
              <summary>Wie wird die Auslastung berechnet?</summary>
              <p>
                Geplante Stunden aller Einsatzorte ÷ verfügbare Monatsstunden × 100. Jeder Termin
                einer Serie zählt einzeln. Andere Aufgaben wie Verwaltung können freie
                Einsatzstunden bereits binden.
              </p>
              {historic ? (
                <p>
                  Für abgeschlossene Monate werden nur die für diesen Monat hinterlegten Stunden-
                  und Kostenplanwerte ausgewiesen.
                </p>
              ) : (
                <p>
                  TNC berechnet die verfügbaren Stunden aus Vertragsstunden und Arbeitstagen im
                  Planmonat, berücksichtigt Feiertage im Durchschnitt der Standortkalender und
                  verteilt den Jahresurlaub anteilig. Eigene Planwerte haben Vorrang.
                </p>
              )}
              <p>
                Unverplante Fixkosten sind der Anteil der festen Monatskosten, der auf freie
                Einsatzstunden entfällt. Bei 50 % Auslastung sind das 50 % der Fixkosten. Der Betrag
                ist ein Planwert. Ein niedrigerer Stundensatz allein senkt die festen Monatskosten
                nicht.
              </p>
            </details>
          </>
        )}
        <span role="status">{notice}</span>
      </div>
    </section>
  );
}
