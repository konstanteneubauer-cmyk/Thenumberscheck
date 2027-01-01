import { SavingsDisclosure } from "./savings-disclosure";
import { Package } from "lucide-react";
import { countedUnit } from "@/lib/material-unit";
import { monthName, countedBasis } from "@/lib/site-comparison";
import { savingsDay } from "@/lib/savings";
import { inventoryValue, type MaterialReport } from "@/lib/savings-overview";
import { comparisonNote, operand, unitPrice } from "@/lib/calculation-format";
import { Calculation, Stat, euro, num, dateLabel } from "./savings-ui";

export function MaterialSavings({
  report,
  siteId,
  month,
  active = true,
  closed = false,
}: {
  report: MaterialReport;
  siteId: string;
  month: string;
  active?: boolean;
  closed?: boolean;
}) {
  const { metric, rows } = report;
  const {
    site,
    unit,
    leader,
    reason,
    stock,
    conflict,
    rate,
    amount,
    delta,
    best,
    saving,
    reach,
    reachAmount,
    measured,
    unrounded,
    days,
    whole,
    remaining,
    expected,
    excess,
    consumption,
    purchase,
    size,
  } = rows.find((r) => r.site.id === siteId)!;
  const prices = rows.filter((row) => row.unit === unit);
  const usageCost = unrounded ? unitPrice(unrounded.consumption) : euro(consumption);
  const purchaseCost = unrounded ? unitPrice(unrounded.purchase) : euro(purchase);
  const qty = (n: number) => operand(n) + " " + countedUnit(n, unit);
  const single = countedUnit(1, unit);
  const date = stock ? dateLabel(savingsDay(new Date(stock.recorded_at))) : "";
  const difference =
    rate !== null && best
      ? site.name +
        " " +
        unitPrice(rate) +
        " − " +
        best.site.name +
        " " +
        unitPrice(best.rate) +
        " je " +
        single
      : "Mindestens zwei vergleichbare Standortpreise erforderlich.";
  const issue = "Widersprüchliche Zählungen";
  const period =
    reachAmount !== null
      ? qty(reachAmount) + " in " + num(days) + (days === 1 ? " Tag" : " Tagen")
      : conflict
        ? issue
        : reason || "Zählungen fehlen";
  return (
    <SavingsDisclosure
      id={"sp-report-" + month}
      title={metric.label + " · " + site.name}
      icon={Package}
      context={monthName(month)}
    >
      <div className="sp-stats">
        <Stat
          title="Gebundenes Kapital"
          value={stock ? euro(inventoryValue(stock.value, rate)) : "–"}
          note={
            !stock
              ? conflict
                ? issue
                : "Kein Bestand erfasst"
              : rate === null
                ? qty(stock.value) + " · Preis fehlt"
                : qty(stock.value) + " zu je " + unitPrice(rate)
          }
          formula={
            !stock
              ? conflict
                ? issue
                : "Keine Zählung mit passender Einheit"
              : rate === null
                ? qty(stock.value) + " am " + date + " · Preis fehlt"
                : "Bestand am " +
                  date +
                  " · " +
                  qty(stock.value) +
                  " × " +
                  unitPrice(rate) +
                  " je " +
                  single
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
            stock && reachAmount
              ? "Bestand am " +
                date +
                " · " +
                qty(stock.value) +
                " ÷ " +
                qty(reachAmount) +
                " × " +
                operand(days) +
                " Tage"
              : reachAmount === null
                ? period
                : stock?.value === 0
                  ? "Bestand aufgebraucht"
                  : "Kein messbarer Bestandsrückgang im Zeitraum."
          }
        />
        <Stat
          title="Preisunterschied"
          value={unitPrice(delta)}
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
            amount === null ? (
              period
            ) : (
              <>
                {leader && expected !== null && excess !== null && amount !== null && (
                  <>
                    <b>
                      Niedrigster Verbrauch pro {metric.basis.label} · {leader.site.name}
                    </b>
                    <p>
                      {qty(leader.measured!.amount)} ÷ {operand(leader.size)}{" "}
                      {countedBasis(metric.basis.label, leader.size)} × {operand(size)}{" "}
                      {countedBasis(metric.basis.label, size)} ≈ {qty(expected)}
                    </p>
                    <b>Geschätzter Mehrverbrauch</b>
                    <p>
                      {rate === null
                        ? "Preis fehlt"
                        : `(${qty(amount)} − ${qty(expected)}) × ${unitPrice(rate)} je ${single} ≈ ${usageCost}`}
                    </p>
                  </>
                )}
                <b>Preisvorteil für den verbleibenden Bedarf</b>
                <p>{difference}</p>
                {remaining !== null && purchase !== null && (
                  <p>
                    {qty(remaining)} × {unitPrice(delta)} ≈ {purchaseCost}
                  </p>
                )}
                {consumption !== null && purchase !== null && (
                  <p>
                    {usageCost} + {purchaseCost} {unrounded ? "≈" : "="} {euro(saving)}
                  </p>
                )}
                {unrounded && <p>Erst die Summe wird auf Cent gerundet.</p>}
                {whole && saving !== null && <p>{euro(saving)} × 12 Monate</p>}
              </>
            )
          }
        />
      </div>
      <div className="sp-body">
        {comparisonNote(measured) && <p className="sp-muted">{comparisonNote(measured)}</p>}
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
              {prices.map((r) => (
                <tr
                  key={r.site.id}
                  className={r.site.id === siteId ? (r.delta ? "sp-alert" : "sp-current") : ""}
                >
                  <td>{r.site.name}</td>
                  <td>{unitPrice(r.rate)}</td>
                  <td>
                    <Calculation
                      title={"Preisabstand · " + r.site.name}
                      formula={
                        r.delta === null
                          ? "Vergleichspreis fehlt"
                          : unitPrice(r.rate) + " − " + unitPrice(r.best!.rate)
                      }
                    >
                      {unitPrice(r.delta)}
                    </Calculation>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {prices.length < rows.length && (
          <p>Standorte mit einer anderen Zähleinheit sind vom Vergleich ausgenommen.</p>
        )}
        {!active ? (
          <p>Dieser Artikel ist deaktiviert. Die Angaben zeigen den bisherigen Verlauf.</p>
        ) : conflict ? (
          <p>Bitte die unterschiedlichen Bestände zum selben Zeitpunkt im Verlauf prüfen.</p>
        ) : (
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
                : closed
                  ? "Beim Monatsabschluss fehlten vergleichbare Preise."
                  : "Bitte Preise unter Einstellungen → Kennzahlen hinterlegen."}
          </p>
        )}
      </div>
    </SavingsDisclosure>
  );
}
