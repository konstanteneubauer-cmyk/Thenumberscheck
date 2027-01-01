import { SavingsDisclosure } from "./savings-disclosure";
import { PriceBasis } from "@/components/price-basis";
import { CompanyLink as Link } from "./admin-company-view";
import { CalendarDays, ChevronDown, Droplets, Package, Zap } from "lucide-react";
import { monthDay, monthName } from "@/lib/site-comparison";
import { overview, sumKnown, type MonthlyReport } from "@/lib/savings-overview";
import { Calculation, Stat, euro } from "./savings-ui";

const titles = ["Strom", "Wasser", "Betriebsmittel"];
const icons = [Zap, Droplets, Package] as const;
function periodLabel(first: string, last: string) {
  if (first === last) return monthName(first);
  const start =
    first.slice(0, 4) === last.slice(0, 4)
      ? monthName(first).replace(" " + first.slice(0, 4), "")
      : monthName(first);
  return start + " bis " + monthName(last);
}

// Keep consecutive months together without implying that gaps were included.
function annualPeriod(months: string[]) {
  const ranges: { first: string; last: string }[] = [];
  for (const month of months) {
    const previous = ranges.at(-1);
    if (previous && monthDay(previous.last, 1, 1).startsWith(month)) previous.last = month;
    else ranges.push({ first: month, last: month });
  }
  return ranges.map(({ first, last }) => periodLabel(first, last)).join(", ");
}

function materialBreakdown(report: MonthlyReport) {
  const missingPrice = report.materials.some((article) => article.missingPrice);
  const articles = missingPrice
    ? []
    : report.materials.flatMap(({ metric, total }) =>
        total !== null && total > 0 ? [{ id: metric.id, label: metric.label, total }] : [],
      );
  articles.sort((a, b) => b.total - a.total);
  const visible: { id?: string; label: string; total: number }[] = articles.slice(0, 2);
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
          {missingPrice
            ? "Preis fehlt"
            : report.values[2] === null
              ? "Keine berechenbaren Daten"
              : "Kein Sparpotential ermittelt"}
        </p>
      )}
    </div>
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
  onMonth: (month: string, meter?: "strom" | "wasser") => void;
}) {
  const { totals, total, annual, annualCount, annualBase, annualTotals, annualMonths } =
    overview(reports);
  const first = reports[0]!.month,
    last = reports.at(-1)!.month;
  const best = reports
    .filter((r) => r.total !== null && r.total > 0)
    .sort((a, b) => b.total! - a.total!)[0];
  const partial = reports.some((r) => !r.complete);
  const includesCurrent = reports.some((r) => !r.closed && r.total !== null);
  const period = periodLabel(first, last);
  const amountTable = (
    title: string,
    heading: string,
    rows: { label: string; amount: number | null }[],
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
            <td>{euro(row.amount)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
  return (
    <SavingsDisclosure
      title="Gesamtes Sparpotential · Alle Standorte"
      defaultOpen
      icon={CalendarDays}
      context={period}
    >
      <div className="sp-range-tools">
        <details className="sp-period">
          <summary>
            Zeitraum ändern
            <ChevronDown aria-hidden="true" />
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
            annualBase === null
              ? "Ab dem ersten Monatsabschluss"
              : "Basis: " +
                annualCount +
                (annualCount === 1 ? " Monat" : " Monate") +
                (includesCurrent ? " · vorläufig" : "")
          }
          formula={
            annualBase === null ? (
              "Die Hochrechnung beginnt mit dem ersten abgeschlossenen Monat mit berechenbarem Betrag."
            ) : (
              <>
                <b>{annualPeriod(annualMonths)} · Alle Standorte</b>
                {amountTable(
                  "Summe für die Hochrechnung",
                  "Bereich",
                  titles.map((label, i) => ({ label, amount: annualTotals[i]! })),
                )}
                <div className="sp-period-sum">
                  <b>Summe</b>
                  <b>{euro(annualBase)}</b>
                </div>
                <b>Hochrechnung auf 12 Monate</b>
                <p>
                  {euro(annualBase)} ÷ {annualCount} × 12
                </p>
              </>
            )
          }
        />
      </div>
      <div className="sp-body">
        <PriceBasis />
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
                      {i === 2 ? (
                        <Calculation
                          linked
                          title={titles[i] + " · " + monthName(r.month)}
                          caption={"Gesamt im " + monthName(r.month).split(" ")[0]}
                          formula={materialBreakdown(r)}
                        >
                          {euro(v)}
                        </Calculation>
                      ) : v === null ? (
                        euro(v)
                      ) : (
                        <button
                          type="button"
                          onClick={() => onMonth(r.month, i === 0 ? "strom" : "wasser")}
                          aria-label={
                            titles[i] +
                            " · " +
                            monthName(r.month) +
                            " · " +
                            euro(v) +
                            " für alle Standorte anzeigen"
                          }
                        >
                          {euro(v)}
                        </button>
                      )}
                    </td>
                  ))}
                  <td>
                    <b>
                      <Calculation
                        title={monthName(r.month)}
                        formula={r.missingPrice ? "Preis fehlt" : add(r.values)}
                      >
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
    </SavingsDisclosure>
  );
}
