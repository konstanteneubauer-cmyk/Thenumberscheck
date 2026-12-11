import { Link } from "@tanstack/react-router";
import { CalendarDays, ChevronDown, Droplets, Package, Zap } from "lucide-react";
import { monthName } from "@/lib/site-comparison";
import { overview, sumKnown, type MonthlyReport } from "@/lib/savings-overview";
import { Calculation, Stat, euro } from "./savings-ui";

const titles = ["Strom", "Wasser", "Betriebsmittel"];
const icons = [Zap, Droplets, Package] as const;
function breakdown(report: MonthlyReport, index: number) {
  if (index === 2) {
    const articles = report.materials.flatMap(({ metric, total }) =>
      total !== null && total > 0 ? [{ id: metric.id, label: metric.label, total }] : [],
    );
    const visible: { id?: string; label: string; total: number }[] = articles
      .slice(0, 2)
      .sort((a, b) => b.total - a.total);
    const rest = articles.slice(2);
    if (rest.length === 1) visible.push(rest[0]!);
    if (rest.length > 1)
      visible.push({
        label: "Weitere Betriebsmittel",
        total: sumKnown(rest.map((article) => article.total))!,
      });
    return (
      <div className="sp-material-summary">
        <b>Sparpotential aller Standorte</b>
        {visible.map((row, i) => (
          <div key={i}>
            {row.id ? (
              <Link
                className="sp-hint-link"
                to="/uebersichten"
                search={{ monat: report.month, artikel: row.id }}
              >
                {row.label}
              </Link>
            ) : (
              <span>{row.label}</span>
            )}
            <strong>{euro(row.total)}</strong>
          </div>
        ))}
        {!visible.length && (
          <p>
            {report.values[2] === null
              ? "Keine berechenbaren Daten"
              : "Kein Sparpotential ermittelt"}
          </p>
        )}
      </div>
    );
  }
  const meter = index === 0 ? report.strom : report.wasser;
  if (!meter.rows.length) return "Keine Standorte vorhanden.";
  return (
    <table className="sp-meter-breakdown">
      <thead>
        <tr>
          <th scope="col">Standort</th>
          <th scope="col">Vergleich mit</th>
          <th scope="col">Betrag</th>
        </tr>
      </thead>
      <tbody>
        {meter.rows.map((r) => (
          <tr key={r.site.id}>
            <th scope="row">{r.site.name}</th>
            <td>{r.comparable ? meter.leader?.site.name : "–"}</td>
            <td>
              {r.saving === null ? (
                "Daten fehlen"
              ) : (
                <Link
                  className="sp-hint-link"
                  to="/uebersichten"
                  search={{
                    monat: report.month,
                    bereich: index === 0 ? "strom" : "wasser",
                    standort: r.site.id,
                  }}
                  aria-label={euro(r.saving) + " im Standortvergleich öffnen · " + r.site.name}
                >
                  {euro(r.saving)}
                </Link>
              )}
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}
function add(values: (number | null)[]) {
  return (
    values
      .filter((v) => v !== null)
      .map(euro)
      .join(" + ") || "Keine vergleichbaren Daten"
  );
}
export function SavingsTotal({
  reports,
  options,
  onRange,
  onMonth,
}: {
  reports: MonthlyReport[];
  options: { id: string; label: string }[];
  onRange: (from: string, to: string) => void;
  onMonth: (month: string) => void;
}) {
  const { totals, total, annual } = overview(reports);
  const first = reports[0]!.month,
    last = reports.at(-1)!.month;
  const best = reports
    .filter((r) => r.total !== null && r.total > 0)
    .sort((a, b) => b.total! - a.total!)[0];
  const partial = reports.some((r) => !r.complete);
  const period =
    first === last
      ? monthName(first)
      : monthName(first).replace(
          first.slice(0, 4) === last.slice(0, 4) ? " " + first.slice(0, 4) : "",
          "",
        ) +
        " bis " +
        monthName(last);
  const amountTable = (
    title: string,
    heading: string,
    rows: { label: string; amount: number | null; target?: string }[],
  ) => (
    <table className="sp-monthly-amounts" aria-label={title}>
      <thead>
        <tr>
          <th scope="col">{heading}</th>
          <th scope="col">Betrag</th>
        </tr>
      </thead>
      <tbody>
        {rows.map((row) => (
          <tr key={row.label}>
            <td>{row.label}</td>
            <td>
              {row.target && row.amount !== null ? (
                <a className="sp-hint-link" href={"#" + row.target}>
                  {euro(row.amount)}
                </a>
              ) : (
                euro(row.amount)
              )}
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
  return (
    <section className="sp-panel">
      <div className="sp-bar">
        <CalendarDays />
        <h2>Gesamtes Sparpotential · Alle Standorte</h2>
        <details className="sp-period">
          <summary>
            {period}
            <ChevronDown />
          </summary>
          <div>
            {["Von", "Bis"].map((label, i) => (
              <label key={label}>
                {label}
                <select
                  value={i ? last : first}
                  onChange={(event) => {
                    const id = event.target.value;
                    if (i) onRange(id < first ? id : first, id);
                    else onRange(id, id > last ? id : last);
                  }}
                >
                  {options.map((o) => (
                    <option key={o.id} value={o.id}>
                      {o.label}
                    </option>
                  ))}
                </select>
              </label>
            ))}
          </div>
        </details>
      </div>
      <div className="sp-stats sp-total">
        {titles.map((title, i) => (
          <Stat
            key={title}
            linked
            icon={icons[i]!}
            title={title}
            value={euro(totals[i]!)}
            note={i === 2 ? "Verbrauch und Einkauf" : "Zum sparsamsten Standort"}
            formula={amountTable(
              title,
              "Monat",
              reports.map((r) => ({
                label: monthName(r.month),
                amount: r.values[i]!,
                target: "sparbetrag-" + r.month + "-" + i,
              })),
            )}
          />
        ))}
        <Stat
          title={"Gesamt für " + reports.length + (reports.length === 1 ? " Monat" : " Monate")}
          value={euro(total)}
          note={partial ? "Bisher erfasst" : "Ø " + euro(total! / reports.length) + " pro Monat"}
          formula={amountTable(
            "Gesamt",
            "Bereich",
            titles.map((label, i) => ({ label, amount: totals[i]! })),
          )}
        />
        <Stat
          title="Auf ein Jahr gerechnet"
          value={euro(annual)}
          note={
            total === null
              ? "Keine berechenbaren Werte"
              : "Basis: " + reports.length + (reports.length === 1 ? " Monat" : " Monate")
          }
          formula={
            total === null ? (
              "Für den gewählten Zeitraum liegen keine berechenbaren Beträge vor."
            ) : (
              <>
                <b>{period} · Alle Standorte</b>
                {amountTable(
                  "Summe für die Hochrechnung",
                  "Bereich",
                  titles.map((label, i) => ({ label, amount: totals[i]! })),
                )}
                <div className="sp-period-sum">
                  <b>Summe</b>
                  <b>{euro(total)}</b>
                </div>
                <b>Hochrechnung auf 12 Monate</b>
                <p>
                  {euro(total)} ÷ {reports.length} × 12
                </p>
              </>
            )
          }
        />
      </div>
      <div className="sp-body">
        <div className="sp-scroll">
          <table>
            <thead>
              <tr>
                <th>Monat</th>
                {titles.map((t) => (
                  <th key={t}>{t}</th>
                ))}
                <th>Gesamt</th>
              </tr>
            </thead>
            <tbody>
              {reports.map((r) => (
                <tr key={r.month} className={r === best ? "sp-peak-month" : undefined}>
                  <td>
                    <button type="button" onClick={() => onMonth(r.month)}>
                      {monthName(r.month)}
                    </button>
                    {r === best && <span className="sp-peak-label">Größtes Sparpotential</span>}
                  </td>
                  {r.values.map((v, i) => (
                    <td key={i} id={"sparbetrag-" + r.month + "-" + i} tabIndex={-1}>
                      <Calculation
                        linked
                        title={titles[i] + " · " + monthName(r.month)}
                        {...(i === 2
                          ? { caption: "Gesamt im " + monthName(r.month).split(" ")[0] }
                          : {})}
                        formula={breakdown(r, i)}
                      >
                        {euro(v)}
                      </Calculation>
                    </td>
                  ))}
                  <td>
                    <b>
                      <Calculation title={monthName(r.month)} formula={add(r.values)}>
                        {euro(r.total)}
                      </Calculation>
                    </b>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </section>
  );
}
