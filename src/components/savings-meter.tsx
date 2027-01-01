import { SavingsDisclosure } from "./savings-disclosure";
import { CalendarDays, Droplets, Zap } from "lucide-react";
import { countedBasis, monthName } from "@/lib/site-comparison";
import { comparisonNote, operand, usagePercent } from "@/lib/calculation-format";
import type { ReadingDetail } from "@/lib/site-history";
import type { MeterReport } from "@/lib/savings-overview";
import { Stat, Calculation, num, euro, dateLabel } from "./savings-ui";

export function SavingsMeter({
  report,
  siteId,
  month,
  details,
  closed = false,
}: {
  report: MeterReport;
  siteId: string;
  month: string;
  details: ReadingDetail[];
  closed?: boolean;
}) {
  const { metric, rows, scale, reference } = report;
  const row = rows.find((r) => r.site.id === siteId)!;
  const { site, amount, expected, excess, rate, saving, size, measured } = row;
  const water = metric.id === "wasser";
  const Icon = water ? Droplets : Zap;
  const unit = water ? "m³" : "kWh";
  const basis = metric.basis.label;
  const sizeLabel = operand(size) + " " + countedBasis(basis, size);
  const quantity = (n: number | null) => (n === null ? "–" : num(n, 3) + " " + unit);
  const term = (n: number | null) => (n === null ? "–" : operand(n) + " " + unit);
  const peers = rows.filter((r) => r.comparable).sort((a, b) => a.intensity! - b.intensity!);
  const best = rows.find((r) => r.site.id === report.leader?.site.id);
  const period = measured
    ? dateLabel(measured.from) + " bis " + dateLabel(measured.to)
    : row.reason;
  const full = row.whole;
  const alerts = details
    .filter((d) => d.day.startsWith(month) && d.highUsageDifference !== null)
    .sort((a, b) => b.highUsageDifference! - a.highUsageDifference!);
  const extra = water && excess !== null ? num(excess * 1000) + " Liter" : quantity(excess);
  const compare =
    expected === null || reference === null || !best ? (
      report.stationarySite ? (
        `Zählerstillstand am Standort ${report.stationarySite.name}. Bei unverändertem Zählerstand lässt sich kein verlässlicher Vergleichswert berechnen.`
      ) : (
        "Mindestens zwei Standorte mit gleicher Ablesespanne und gültiger Bezugsgröße erforderlich."
      )
    ) : (
      <>
        <b>
          Niedrigster Verbrauch pro {basis} · {best.site.name}
        </b>
        <p>
          {term(best.amount)} ÷ {operand(best.size)} {countedBasis(basis, best.size)} ≈{" "}
          {operand(reference)} {unit} pro {basis}
        </p>
        <b>Vergleichswert für {site.name}</b>
        <p>
          {operand(reference)} {unit} pro {basis} × {sizeLabel} ≈ {term(expected)}
        </p>
      </>
    );
  const diff = (
    <>
      {compare}
      {excess !== null && (
        <p>
          {excess > 0
            ? term(amount) +
              " − " +
              term(expected) +
              " ≈ " +
              term(excess) +
              (water ? " ≈ " + operand(excess * scale) + " Liter" : "")
            : "Kein Mehrverbrauch gegenüber dem sparsamsten Standort."}
        </p>
      )}
    </>
  );
  const formula = (
    <>
      {diff}
      {excess !== null && excess > 0 && (
        <p>
          {rate === null
            ? closed
              ? "Beim Monatsabschluss war kein Preis hinterlegt."
              : "Preis unter Kennzahlen festlegen"
            : term(excess) + " × " + operand(rate) + " €/" + unit}
        </p>
      )}
    </>
  );
  const annual = full && saving !== null && saving > 0 ? saving * 12 : null;
  const advice = water
    ? "Auslastung, Spültechnik und Sanitäranlagen prüfen."
    : "Gerätelaufzeiten und Betriebsabläufe prüfen.";
  return (
    <>
      <SavingsDisclosure
        id={"sp-report-" + month}
        title={metric.label + " · " + site.name}
        icon={Icon}
        context={monthName(month)}
      >
        <div className={annual === null ? "sp-stats" : "sp-stats sp-meter-annual"}>
          <Stat
            title="Verbrauch"
            value={quantity(amount)}
            note={size > 0 ? "bei " + sizeLabel : "Bezugsgröße fehlt"}
            formula={
              measured ? (
                <>
                  {period}
                  <p>
                    {term(measured.last.value)} − {term(measured.first.value)}
                  </p>
                </>
              ) : (
                row.reason
              )
            }
          />
          <Stat
            title={
              best
                ? "Niedrigster Verbrauch pro " + basis + " · " + best.site.name
                : "Vergleichswert"
            }
            value={quantity(expected)}
            note={expected === null ? "Vergleich fehlt" : "auf " + sizeLabel + " umgerechnet"}
            formula={compare}
          />
          <Stat
            title="Mehrverbrauch"
            value={extra}
            note={
              !best || expected === null
                ? "Vergleich fehlt"
                : excess === 0
                  ? "Niedrigster Verbrauch"
                  : row.difference === null
                    ? "gegenüber " + best.site.name
                    : usagePercent(row.difference) + " % mehr als " + best.site.name
            }
            formula={diff}
          />
          <Stat
            title={"Sparpotential · " + site.name}
            value={euro(saving)}
            note={rate === null ? "Preis fehlt" : "bei " + operand(rate) + " €/" + unit}
            formula={formula}
          />
          {annual !== null && (
            <Stat
              icon={CalendarDays}
              title="Hochrechnung des Mehrverbrauchs"
              value={euro(annual)}
              note="pro Jahr"
              formula={
                <>
                  <p>{euro(saving)} × 12 Monate</p>
                  <p>Bei gleichbleibendem Mehrverbrauch gegenüber {best?.site.name}.</p>
                  <p>Gesamtübersicht = Ø der Monate mit berechenbarem Betrag × 12.</p>
                </>
              }
            />
          )}
        </div>
        <div className="sp-body">
          <h3>{water ? "Wasserverbrauch" : "Stromverbrauch"} im Vergleich</h3>
          <div className="sp-scroll">
            <table className="sp-meter-comparison">
              <thead>
                <tr>
                  <th>Standort</th>
                  <th>Verbrauch</th>
                  <th>{water ? countedBasis(basis, 2) : "Fläche"}</th>
                  <th>
                    {unit} pro {basis}
                  </th>
                  <th>{best ? "Sparpotential gegenüber " + best.site.name : "Sparpotential"}</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((p) => (
                  <tr
                    key={p.site.id}
                    className={
                      p === row
                        ? row.difference !== null && row.difference >= 0.15
                          ? "sp-alert"
                          : "sp-current"
                        : ""
                    }
                  >
                    <td>{p.site.name}</td>
                    <td>
                      {quantity(p.amount)}
                      {p.measured && p.reason && (
                        <small>
                          {dateLabel(p.measured.from)} bis {dateLabel(p.measured.to)}
                        </small>
                      )}
                    </td>
                    <td>{p.size > 0 ? num(p.size) + (water ? "" : " m²") : "–"}</td>
                    <td>
                      <Calculation
                        title={p.site.name}
                        formula={
                          p.intensity === null
                            ? p.reason
                            : term(p.amount) +
                              " ÷ " +
                              operand(p.size) +
                              " " +
                              countedBasis(basis, p.size)
                        }
                      >
                        {p.intensity === null ? "–" : num(p.intensity / scale, 4)}
                      </Calculation>
                      {!p.comparable && " *"}
                    </td>
                    <td>
                      {euro(p.saving)}
                      {p.difference !== null && p.difference > 0 && (
                        <small>{usagePercent(p.difference)} % Mehrverbrauch</small>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr id={"sp-meter-total-" + month} tabIndex={-1}>
                  <td colSpan={4}>Alle Standorte</td>
                  <td>
                    <b>{euro(report.total)}</b>
                  </td>
                </tr>
              </tfoot>
            </table>
          </div>
          {(report.period?.newerThrough || report.period?.earlierFrom) && (
            <p className="sp-muted">{comparisonNote(report.period)}</p>
          )}
          {peers.length < rows.length && (
            <p className="sp-muted">
              * Außerhalb des Vergleichs.{" "}
              {peers.length ? "Ablesezeitraum oder Bezugsgröße prüfen." : compare}
              {peers.length > 1 && report.period && !comparisonNote(report.period) && (
                <>
                  {" "}
                  Vergleich vom {dateLabel(report.period.from)} bis {dateLabel(report.period.to)}.
                </>
              )}
            </p>
          )}
          <p>
            <b>{full ? "Messzeitraum" : "Teilzeitraum"}</b> · {period}
          </p>
          {(alerts.length > 0 ||
            (row.difference ?? 0) >= 0.15 ||
            ((saving ?? 0) > 0 && (row.difference ?? 0) >= 0.001)) && (
            <p>
              <b>Zuerst prüfen</b> · {advice}
            </p>
          )}
        </div>
      </SavingsDisclosure>
    </>
  );
}
