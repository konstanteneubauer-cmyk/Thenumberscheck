import { Fragment, useMemo, useState } from "react";
import { BriefcaseBusiness, ChevronRight, ListChecks } from "lucide-react";
import { useJobs } from "@/hooks/use-jobs";
import { useStaffCapacity } from "@/hooks/use-staff-capacity";
import { cleaningOrderReport } from "@/lib/cleaning-orders";
import { capacitySummary, staffUtilization } from "@/lib/staff-utilization";
import { hoursLabel, money } from "@/lib/jobs";
import { monthName } from "@/lib/site-comparison";
import { Button } from "./ui/button";
import { CompanyLink } from "./admin-company-view";
import { SavingsDisclosure } from "./savings-disclosure";

type Report = ReturnType<typeof cleaningOrderReport>;
type Row = Report["rows"][number];

function OrderLink({ month, id }: { month: string; id: string }) {
  return (
    <Button asChild size="sm" variant="gold">
      <CompanyLink to="/einsaetze" search={{ monat: month, auftrag: id }}>
        Auftrag öffnen
      </CompanyLink>
    </Button>
  );
}

function OrderTable({ report: r, month }: { report: Report; month: string }) {
  const [picked, setPicked] = useState<string | null>(null);
  const expanded = picked ?? r.rows[0]?.id;
  const extra = r.extra !== 0;
  return (
    <>
      <div className="cs-source">
        <p>
          {r.rows.length} {r.rows.length === 1 ? "Auftrag" : "Aufträge"} · {r.visits}{" "}
          {r.visits === 1 ? "Einsatz" : "Einsätze"} ·{" "}
          {r.actualCount === 0
            ? "Planwerte"
            : r.actualCount === r.visits
              ? "Ist-Werte"
              : r.actualCount + " mit Ist-Werten · übrige Einsätze laut Plan"}{" "}
          · Beträge netto
        </p>
        <p>
          <b>{money(r.contribution)}</b> Deckungsbeitrag vor Gemeinkosten
        </p>
      </div>
      <div className="sp-scroll">
        <table className="cs-table">
          <caption className="sr-only">Erlöse und Kosten je Auftrag</caption>
          <thead>
            <tr>
              <th scope="col">Auftrag</th>
              <th scope="col">Umsatz netto</th>
              <th scope="col">Personal</th>
              <th scope="col">Betriebsmittel</th>
              {extra && <th scope="col">Weitere Kosten</th>}
              <th scope="col">Deckungsbeitrag</th>
            </tr>
          </thead>
          <tbody>
            {r.rows.map((row) => {
              const open = expanded === row.id;
              return (
                <Fragment key={row.id}>
                  <tr className={open ? "cs-selected" : undefined}>
                    <th scope="row">
                      <button
                        type="button"
                        aria-expanded={open}
                        aria-controls={open ? "cs-order-detail" : undefined}
                        onClick={() => setPicked(open ? "" : row.id)}
                      >
                        <ChevronRight size={16} aria-hidden="true" />
                        <span>
                          {row.site}
                          <small>{row.job.task}</small>
                        </span>
                      </button>
                    </th>
                    <td>{money(row.revenue)}</td>
                    <td>{money(row.personnel)}</td>
                    <td>{money(row.material)}</td>
                    {extra && <td>{money(row.extra)}</td>}
                    <td className={row.contribution < 0 ? "cs-loss" : undefined}>
                      <b>{money(row.contribution)}</b>
                    </td>
                  </tr>
                  {open && (
                    <tr>
                      <td className="cs-detail" colSpan={extra ? 6 : 5}>
                        <div id="cs-order-detail">
                          <div>
                            <strong>
                              {money(row.revenue)} − {money(row.personnel)} − {money(row.material)}
                              {row.extra !== 0 && " − " + money(row.extra)} ={" "}
                              {money(row.contribution)}
                            </strong>
                            <small>
                              {row.contribution < 0
                                ? money(-row.contribution) +
                                  " fehlen zur Deckung der Auftragskosten."
                                : "Deckungsbeitrag vor Gemeinkosten."}{" "}
                              · {hoursLabel(row.hours)} Personal
                            </small>
                          </div>
                          <OrderLink month={month} id={row.id} />
                        </div>
                      </td>
                    </tr>
                  )}
                </Fragment>
              );
            })}
          </tbody>
          <tfoot>
            <tr>
              <th scope="row">Alle Aufträge</th>
              {[
                r.revenue,
                r.personnel,
                r.material,
                ...(extra ? [r.extra] : []),
                r.contribution,
              ].map((v, i) => (
                <td key={i}>{money(v)}</td>
              ))}
            </tr>
          </tfoot>
        </table>
      </div>
    </>
  );
}

function Priorities({
  report,
  month,
  staffing,
  capacityPending,
}: {
  report: Report;
  month: string;
  staffing: ReturnType<typeof capacitySummary> | null;
  capacityPending: boolean;
}) {
  const losses = report.rows.filter((row) => row.contribution < 0);
  const lowestHourly = report.rows
    .filter((row) => row.hours > 0)
    .sort((a, b) => a.perHour - b.perHour)[0];
  const largestMaterial = report.rows
    .filter((row) => row.material > 0)
    .sort((a, b) => b.material - a.material)[0];
  const overruns = report.rows
    .filter((row) => row.materialOverPlan > 0)
    .sort((a, b) => b.materialOverPlan - a.materialOverPlan);
  const over = staffing?.overloaded[0],
    free = staffing?.free[0];
  const entry = (row: Row, text: string, value: string) => (
    <li key={row.id} className="cs-alert">
      <div>
        <b>
          {row.site} · {row.job.task}
        </b>
        <p>{text}</p>
      </div>
      <strong>{value}</strong>
      <OrderLink month={month} id={row.id} />
    </li>
  );
  return (
    <div className="sp-body cs-priorities">
      {report.visits > 0 && (
        <dl className="cs-finances">
          {(
            [
              ["Auftragsumsatz netto", report.revenue],
              ["Personal in Aufträgen", report.personnel],
              ["Betriebsmittel", report.material],
              ...(report.extra !== 0 ? [["Weitere Kosten", report.extra] as const] : []),
              ["Deckungsbeitrag vor Gemeinkosten", report.contribution],
            ] as const
          ).map(([label, amount]) => (
            <div key={label}>
              <dt>{label}</dt>
              <dd>{money(amount)}</dd>
            </div>
          ))}
        </dl>
      )}
      <h3>Aufträge mit Unterdeckung</h3>
      {losses.length ? (
        <ul>
          {losses.map((row) =>
            entry(row, "Die Auftragskosten übersteigen den Nettoumsatz.", money(row.contribution)),
          )}
        </ul>
      ) : (
        <p>
          {report.visits
            ? "Alle erfassten Aufträge decken ihre zugeordneten Kosten."
            : "Für diesen Monat sind keine Einsätze erfasst."}
        </p>
      )}
      {!losses.length && report.rows.length > 1 && lowestHourly && (
        <ul>
          <li>
            <div>
              <b>
                {lowestHourly.site} · {lowestHourly.job.task}
              </b>
              <p>Niedrigster Deckungsbeitrag je Personalstunde im Auftragsvergleich.</p>
            </div>
            <b>{money(lowestHourly.perHour)}/h</b>
            <OrderLink month={month} id={lowestHourly.id} />
          </li>
        </ul>
      )}
      <h3>Materialeinsatz prüfen</h3>
      {overruns.length ? (
        <ul>
          {overruns.map((row) =>
            entry(
              row,
              "Materialkosten über Plan bei Einsätzen mit Ist-Werten.",
              "+" + money(row.materialOverPlan),
            ),
          )}
        </ul>
      ) : (
        <p>
          {report.actualCount
            ? "Bei den erfassten Ist-Einsätzen liegt kein Auftrag über seinen geplanten Materialkosten."
            : "Der Planvergleich beginnt mit den ersten erfassten Ist-Kosten."}
        </p>
      )}
      {!report.actualCount && largestMaterial && (
        <ul>
          <li>
            <div>
              <b>
                {largestMaterial.site} · {largestMaterial.job.task}
              </b>
              <p>Höchste eingeplante Betriebsmittelkosten im Monat.</p>
            </div>
            <b>{money(largestMaterial.material)}</b>
            <OrderLink month={month} id={largestMaterial.id} />
          </li>
        </ul>
      )}
      {staffing && (
        <>
          <h3>Teamplanung prüfen</h3>
          <p>
            {over && free
              ? "Prüfen Sie, ob " +
                free.person.name +
                " bis zu " +
                hoursLabel(Math.min(over.difference!, -free.difference!)) +
                " von " +
                over.person.name +
                " übernehmen kann. Einsatzzeit, Ort und Qualifikation müssen passen."
              : over
                ? over.person.name + " ist um " + hoursLabel(over.difference!) + " überplant."
                : free
                  ? free.person.name +
                    " hat " +
                    hoursLabel(-free.difference!) +
                    " für weitere Einsätze frei."
                  : staffing.missing
                    ? "Für die Auslastung fehlen noch Planstunden."
                    : "Keine Abweichung von den hinterlegten Planstunden."}
          </p>
        </>
      )}
      {capacityPending && (
        <p>Die Auslastung sehen Sie im Bereich „Auslastung der Mitarbeitenden“.</p>
      )}
    </div>
  );
}

export function CleaningOrderSavings({
  company,
  user,
  month,
  current,
}: {
  company: string;
  user: string;
  month: string;
  current: string;
}) {
  const jobs = useJobs(company, month, 30_000);
  const { query } = useStaffCapacity(company, user, month);
  const visits = jobs.data?.jobs;
  const report = useMemo(
    () => (!jobs.error && visits ? cleaningOrderReport(visits) : null),
    [jobs.error, visits],
  );
  const staffing =
    month >= current && query.data && !query.isError && jobs.data?.employees.length
      ? capacitySummary(staffUtilization(jobs.data, query.data))
      : null;
  const status = jobs.error ? (
    <p className="sp-body" role="alert">
      {jobs.error}{" "}
      <Button variant="branch" onClick={jobs.reload}>
        Erneut versuchen
      </Button>
    </p>
  ) : (
    <p className="sp-body" role="status">
      Aufträge werden geladen …
    </p>
  );
  return (
    <>
      <SavingsDisclosure
        title="Welche Aufträge tragen sich?"
        icon={BriefcaseBusiness}
        defaultOpen
        context={monthName(month)}
      >
        {!report ? (
          status
        ) : report.rows.length ? (
          <OrderTable key={month} report={report} month={month} />
        ) : (
          <p className="sp-body">Für diesen Monat sind keine Einsätze erfasst.</p>
        )}
      </SavingsDisclosure>
      <SavingsDisclosure title="Was zuerst prüfen?" icon={ListChecks}>
        {report ? (
          <Priorities
            report={report}
            month={month}
            staffing={staffing}
            capacityPending={month >= current && (!query.data || query.isError)}
          />
        ) : (
          status
        )}
      </SavingsDisclosure>
    </>
  );
}
