import { CalendarDays, ChevronDown, Droplets, Package, Zap } from "lucide-react";
import { monthName } from "@/lib/site-comparison";
import { overview, sumKnown, type MonthlyReport } from "@/lib/savings-overview";
import { MouseHint } from "@/components/ui/tooltip";
import { Calculation, Stat, euro, num } from "./savings-ui";

const titles = ["Strom", "Wasser", "Betriebsmittel"];
const icons = [Zap, Droplets, Package] as const;
function benchmark(report: MonthlyReport, index: number) {
  if (index === 2) return "Je Artikel: sparsamster Verbrauch und günstigster Einkaufspreis";
  const meter = index === 0 ? report.strom : report.wasser;
  return meter.leader
    ? "Niedrigster Verbrauch pro " + meter.metric.basis.label + ": " + meter.leader.site.name
    : "Kein vergleichbarer Standort";
}
function breakdown(report: MonthlyReport, index: number) {
  if (index === 2) {
    const articles = report.materials.flatMap(({ metric, total }) =>
      total !== null && total > 0 ? [{ label: metric.label, total }] : [],
    );
    const visible = articles.slice(0, 2).sort((a, b) => b.total - a.total);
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
        <p>{benchmark(report, index)}</p>
        {visible.map((row, i) => (
          <div key={i}>
            <span>{row.label}</span>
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
  const items = (index === 0 ? report.strom : report.wasser).rows.map((r) => ({
    name:
      r.site.name +
      (r.comparable
        ? " · Vergleich mit " + (index === 0 ? report.strom : report.wasser).leader?.site.name
        : ""),
    value: r.saving,
    formula:
      r.excess && r.saving !== null
        ? num(r.excess, 3) + (index === 0 ? " kWh" : " m³") + " × " + num(r.rate, 5) + " € = "
        : "",
  }));
  return (
    <>
      {!items.length && "Keine Artikel eingerichtet."}
      {items.map((item, i) => (
        <div key={i}>
          {item.name} · {item.formula}
          {item.value === null ? "Daten fehlen" : euro(item.value)}
        </div>
      ))}
    </>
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
  const peak = best ? best.values.indexOf(Math.max(...best.values.map((v) => v ?? 0))) : 0;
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
            icon={icons[i]!}
            title={title}
            value={euro(totals[i]!)}
            note={i === 2 ? "Verbrauch und Einkauf" : "Zum sparsamsten Standort"}
            formula={
              i < 2 ? (
                <table className="sp-monthly-amounts" aria-label={title}>
                  <thead>
                    <tr>
                      <th scope="col">Monat</th>
                      <th scope="col">Betrag</th>
                    </tr>
                  </thead>
                  <tbody>
                    {reports.map((r) => (
                      <tr key={r.month}>
                        <td>{monthName(r.month)}</td>
                        <td>{euro(r.values[i]!)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              ) : (
                <>
                  <b>
                    Mehrverbrauch gegenüber dem sparsamsten Standort je Artikel zum eigenen Preis
                    plus Preisvorteil für den Restbedarf
                  </b>
                  {reports.map((r) => (
                    <div key={r.month}>
                      {monthName(r.month)} · {euro(r.values[i]!)}
                    </div>
                  ))}
                </>
              )
            }
          />
        ))}
        <Stat
          title={"Gesamt für " + reports.length + (reports.length === 1 ? " Monat" : " Monate")}
          value={euro(total)}
          note={partial ? "Bisher erfasst" : "Ø " + euro(total! / reports.length) + " pro Monat"}
          formula={
            <>
              <b>{period}</b>
              <p>{add(totals)}</p>Die Berechnung nutzt die hinterlegten Preise. Tarifalternativen,
              Lagerwerte und weitere Hinweise werden separat ausgewiesen.
            </>
          }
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
                <p>
                  {add(totals)} = {euro(total)}
                </p>
                <b>Hochrechnung auf 12 Monate</b>
                <p>
                  {euro(total)} ÷ {reports.length} × 12
                </p>
                {partial && <p>Teilmonate zählen als ganze Monate.</p>}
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
                    <td key={i}>
                      {r === best && i === peak && v !== null && r.total !== null ? (
                        <MouseHint
                          side="top"
                          content={
                            <div className="comparison-calculation sp-peak-hint">
                              <h3>
                                {titles[i]} im {monthName(r.month).split(" ")[0]}
                              </h3>
                              <section>
                                {euro(v)} von {euro(r.total)} Sparpotential aller Standorte
                                <p>{benchmark(r, i)}</p>
                              </section>
                              <footer>
                                Anteil am Monat <strong>{num((100 * v) / r.total, 1)} %</strong>
                              </footer>
                            </div>
                          }
                        >
                          <span className="sp-value sp-peak-value">{euro(v)}</span>
                        </MouseHint>
                      ) : (
                        <Calculation
                          title={titles[i] + " · " + monthName(r.month)}
                          {...(i === 2
                            ? { caption: "Gesamt im " + monthName(r.month).split(" ")[0] }
                            : {})}
                          formula={breakdown(r, i)}
                        >
                          {euro(v)}
                        </Calculation>
                      )}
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
