import { Package } from "lucide-react";
import { countedUnit } from "@/lib/material-unit";
import { monthName, countedBasis } from "@/lib/site-comparison";
import { savingsDay } from "@/lib/savings";
import type { MaterialReport } from "@/lib/savings-overview";
import { Calculation, Stat, euro, num, dateLabel } from "./savings-ui";

export function MaterialSavings({
  report,
  siteId,
  month,
}: {
  report: MaterialReport;
  siteId: string;
  month: string;
}) {
  const { metric, unit, rows, leader } = report;
  const {
    site,
    stock,
    rate,
    amount,
    delta,
    best,
    saving,
    reach,
    days,
    whole,
    remaining,
    expected,
    excess,
    consumption,
    purchase,
    size,
  } = rows.find((r) => r.site.id === siteId)!;
  const qty = (n: number) => num(n, 3) + " " + countedUnit(n, unit);
  const single = countedUnit(1, unit);
  const date = stock ? dateLabel(savingsDay(new Date(stock.recorded_at))) : "";
  const difference =
    rate !== null && best
      ? site.name +
        " " +
        euro(rate) +
        " − " +
        best.site.name +
        " " +
        euro(best.rate) +
        " je " +
        single
      : "Mindestens zwei vergleichbare Standortpreise erforderlich.";
  const period =
    amount !== null
      ? qty(amount) + " in " + days + (days === 1 ? " Tag" : " Tagen")
      : "Zählungen fehlen";
  return (
    <section className="sp-panel">
      <div className="sp-bar">
        <Package />
        <h2>
          {metric.label} · {site.name}
        </h2>
        <span>{monthName(month)}</span>
      </div>
      <div className="sp-stats">
        <Stat
          title="Gebundenes Kapital"
          value={stock && rate !== null ? euro(stock.value * rate) : "–"}
          note={
            !stock
              ? "Kein Bestand erfasst"
              : rate === null
                ? "Preis fehlt"
                : qty(stock.value) + " zu je " + euro(rate)
          }
          formula={
            stock
              ? "Bestand am " +
                date +
                " · " +
                qty(stock.value) +
                " × " +
                euro(rate) +
                " je " +
                single
              : "Keine Zählung mit passender Einheit"
          }
        />
        <Stat
          title="Bestandsreichweite"
          value={
            reach === null
              ? "–"
              : reach === 0
                ? "0 Tage"
                : reach < 1
                  ? "Unter einem Tag"
                  : "ca. " + Math.round(reach) + (Math.round(reach) === 1 ? " Tag" : " Tage")
          }
          note={period}
          formula={
            stock && amount
              ? "Bestand am " +
                date +
                " · " +
                qty(stock.value) +
                " ÷ " +
                qty(amount) +
                " × " +
                days +
                " Tage"
              : stock?.value === 0
                ? "Bestand aufgebraucht"
                : "Kein messbarer Bestandsrückgang im Zeitraum."
          }
        />
        <Stat
          title="Preisunterschied"
          value={euro(delta)}
          note={
            best && rate !== null
              ? delta === 0
                ? "Bestpreis · " + best.site.name
                : "je " + single + " gegenüber " + best.site.name
              : "Vergleichspreis fehlt"
          }
          formula={difference}
        />
        <Stat
          title={whole ? "Sparpotential pro Jahr" : "Sparpotential im Zeitraum"}
          value={saving === null ? "–" : euro(saving * (whole ? 12 : 1))}
          note={
            expected !== null && leader
              ? "Verbrauch wie " +
                leader.site.name +
                (purchase !== null && best ? " · Preis wie " + best.site.name : "")
              : amount === null
                ? period
                : best
                  ? "Preisvergleich mit " + best.site.name
                  : "Vergleichspreis fehlt"
          }
          formula={
            <>
              {leader && expected !== null && excess !== null && amount !== null && (
                <>
                  <b>Niedrigster Verbrauch pro {metric.basis.label} · {leader.site.name}</b>
                  <p>
                    {qty(leader.measured!.amount)} ÷ {num(leader.size)}{" "}
                    {countedBasis(metric.basis.label, leader.size)} × {num(size)}{" "}
                    {countedBasis(metric.basis.label, size)} ≈ {qty(expected)}
                  </p>
                  <b>Geschätzter Mehrverbrauch</b>
                  <p>
                    ({qty(amount)} − {qty(expected)}) × {euro(rate)} je {single} ≈{" "}
                    {euro(consumption)}
                  </p>
                </>
              )}
              <b>Preisvorteil für den verbleibenden Bedarf</b>
              <p>{difference}</p>
              {remaining !== null && purchase !== null && (
                <p>
                  {qty(remaining)} × {euro(delta)} ≈ {euro(purchase)}
                </p>
              )}
              {consumption !== null && purchase !== null && (
                <p>
                  {euro(consumption)} + {euro(purchase)} = {euro(saving)}
                </p>
              )}
              {whole && saving !== null && <p>{euro(saving)} × 12 Monate</p>}
            </>
          }
        />
      </div>
      <div className="sp-body">
        <h3>
          {best ? "Einkaufspreise gegenüber " + best.site.name : "Einkaufspreise im Vergleich"}
        </h3>
        <div className="sp-scroll">
          <table>
            <thead>
              <tr>
                <th>Standort</th>
                <th>Preis je {single}</th>
                <th>{best ? "Preisabstand zu " + best.site.name : "Abstand zum Bestpreis"}</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr
                  key={r.site.id}
                  className={r.site.id === siteId ? (r.delta ? "sp-alert" : "sp-current") : ""}
                >
                  <td>{r.site.name}</td>
                  <td>{euro(r.rate)}</td>
                  <td>
                    <Calculation
                      title={"Preisabstand · " + r.site.name}
                      formula={
                        r.delta === null
                          ? "Vergleichspreis fehlt"
                          : euro(r.rate) + " − " + euro(r.best!.rate)
                      }
                    >
                      {euro(r.delta)}
                    </Calculation>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p>
          <b>{delta ? "Zuerst prüfen" : "Einkaufspreise"}</b> ·{" "}
          {delta && best
            ? "Lassen sich die Konditionen von " +
              best.site.name +
              " auf " +
              site.name +
              " übertragen? Füllmenge, Qualität und Lieferkosten abgleichen."
            : delta === 0
              ? "Dieser Standort hat bereits den günstigsten hinterlegten Preis."
              : "Bitte Preise unter Einstellungen → Kennzahlen hinterlegen."}
        </p>
      </div>
    </section>
  );
}
