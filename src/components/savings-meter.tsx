import { CalendarDays, ChartNoAxesColumn, Droplets, Tags, TrendingUp, Zap } from "lucide-react";
import { countedBasis, monthName, monthDay } from "@/lib/site-comparison";
import type { ReadingDetail } from "@/lib/site-history";
import type { MeterReport } from "@/lib/savings-overview";
import { Stat, Advice, Calculation, num, euro, dateLabel } from "./savings-ui";

export function SavingsMeter({
  report,
  siteId,
  month,
  details,
}: {
  report: MeterReport;
  siteId: string;
  month: string;
  details: ReadingDetail[];
}) {
  const { metric, rows, scale, reference } = report;
  const row = rows.find((r) => r.site.id === siteId)!;
  const { site, amount, expected, excess, rate, saving, size, measured } = row;
  const water = metric.id === "wasser";
  const Icon = water ? Droplets : Zap;
  const unit = water ? "m³" : "kWh";
  const basis = metric.basis.label;
  const sizeLabel = num(size) + " " + countedBasis(basis, size);
  const quantity = (n: number | null) => (n === null ? "–" : num(n, 3) + " " + unit);
  const peers = rows.filter((r) => r.comparable).sort((a, b) => a.intensity! - b.intensity!);
  const best = rows.find((r) => r.site.id === report.leader?.site.id);
  const period = measured
    ? dateLabel(measured.from) + " bis " + dateLabel(measured.to)
    : "Ablesungen fehlen";
  const full =
    measured?.from === month + "-01" && (measured.whole || measured.to === monthDay(month, 1, 0));
  const alerts = details
    .filter((d) => d.day.startsWith(month) && d.highUsageDifference !== null)
    .sort((a, b) => b.highUsageDifference! - a.highUsageDifference!);
  const extra = water && excess !== null ? num(excess * 1000) + " Liter" : quantity(excess);
  const compare =
    expected === null || !best ? (
      "Mindestens zwei Standorte mit gleicher Ablesespanne und gültiger Bezugsgröße erforderlich."
    ) : (
      <>
        <b>Niedrigster Verbrauch pro {basis} · {best.site.name}</b>
        <p>
          {quantity(best.amount)} ÷ {num(best.size)} {countedBasis(basis, best.size)} ≈{" "}
          {num(reference, 4)} {unit} pro {basis}
        </p>
        <b>Vergleichswert für {site.name}</b>
        <p>
          {num(reference, 4)} {unit} pro {basis} × {sizeLabel} ≈ {quantity(expected)}
        </p>
      </>
    );
  const diff = (
    <>
      {compare}
      {excess !== null && (
        <p>
          {excess > 0
            ? quantity(amount) + " − " + quantity(expected) + " ≈ " + extra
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
            ? "Preis unter Kennzahlen festlegen"
            : quantity(excess) + " × " + num(rate, 5) + " €/" + unit}
        </p>
      )}
    </>
  );
  const advice = water
    ? "Auslastung, Spültechnik und Sanitäranlagen prüfen."
    : "Gerätelaufzeiten und Betriebsabläufe prüfen.";
  return (
    <>
      <section className="sp-panel">
        <div className="sp-bar">
          <Icon />
          <h2>
            {metric.label} · {site.name}
          </h2>
          <span>{monthName(month)}</span>
        </div>
        <div className="sp-stats">
          <Stat
            title="Verbrauch"
            value={quantity(amount)}
            note={size > 0 ? "bei " + sizeLabel : "Bezugsgröße fehlt"}
            formula={
              measured ? (
                <>
                  {period}
                  <p>
                    {quantity(measured.last.value)} − {quantity(measured.first.value)}
                  </p>
                </>
              ) : (
                row.reason
              )
            }
          />
          <Stat
            title={best ? "Niedrigster Verbrauch pro " + basis + " · " + best.site.name : "Vergleichswert"}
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
                    : num(row.difference * 100, 1) + " % mehr als " + best.site.name
            }
            formula={diff}
          />
          <Stat
            title={"Sparpotential · " + site.name}
            value={euro(saving)}
            note={rate === null ? "Preis fehlt" : "bei " + num(rate, 5) + " €/" + unit}
            formula={formula}
          />
        </div>
        <div className="sp-body">
          <h3>{water ? "Wasserverbrauch" : "Stromverbrauch"} im Vergleich</h3>
          <div className="sp-scroll">
            <table>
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
                    <td>{quantity(p.amount)}</td>
                    <td>{p.size > 0 ? num(p.size) + (water ? "" : " m²") : "–"}</td>
                    <td>
                      <Calculation
                        title={p.site.name}
                        formula={
                          p.intensity === null
                            ? p.reason
                            : quantity(p.amount) +
                              " ÷ " +
                              num(p.size) +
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
                        <small>{num(p.difference * 100, 1)} % Mehrverbrauch</small>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr>
                  <td colSpan={4}>Alle Standorte</td>
                  <td>
                    <b>{euro(report.total)}</b>
                  </td>
                </tr>
              </tfoot>
            </table>
          </div>
          {peers.length < rows.length && (
            <p className="sp-muted">
              * Außerhalb des Vergleichs.{" "}
              {peers.length ? "Ablesezeitraum oder Bezugsgröße prüfen." : compare}
            </p>
          )}
          <p>
            <b>{full ? "Messzeitraum" : "Teilzeitraum"}</b> · {period}
          </p>
          {(alerts.length > 0 || !!excess) && (
            <p>
              <b>Zuerst prüfen</b> · {advice}
            </p>
          )}
        </div>
      </section>
      <section className="sp-list">
        <h2>Wo lohnt sich ein Blick?</h2>
        {alerts.map((a) => {
          const days = a.highUsageDays!,
            ratio = a.highUsageDifference!,
            normal = a.amount! / (1 + ratio);
          const from = new Date(Date.parse(a.day) - days * 86400000).toISOString().slice(0, 10);
          return (
            <Advice
              key={a.entry.id}
              icon={TrendingUp}
              title={"Auffälliger Verbrauch · " + dateLabel(from) + " bis " + dateLabel(a.day)}
              info={
                quantity(a.amount) +
                " in " +
                days +
                (days === 1 ? " Tag" : " Tagen") +
                " gegenüber bisher höchstens " +
                quantity(normal) +
                " für dieselbe Dauer."
              }
              result={"+" + num(ratio * 100, 1) + " %"}
              caption={quantity(a.amount! - normal) + " zusätzlich"}
            >
              Höchster Tagesverbrauch der letzten unauffälligen Intervalle × {days} ={" "}
              {quantity(normal)}. ({quantity(a.amount)} ÷ {quantity(normal)} − 1) × 100 %. {advice}
            </Advice>
          );
        })}
        {row.comparable && best && (
          <Advice
            icon={ChartNoAxesColumn}
            title={"Niedrigster Verbrauch pro " + basis + " · " + best.site.name}
            info={
              row.site.id === best.site.id
                ? "Mit " +
                  num(row.intensity! / scale, 4) +
                  " " +
                  unit +
                  " pro " +
                  basis +
                  " hat dieser Standort den niedrigsten Verbrauch."
                : site.name +
                  " verbraucht " +
                  num(row.intensity! / scale, 4) +
                  " " +
                  unit +
                  " pro " +
                  basis +
                  ", " +
                  best.site.name +
                  " " +
                  num(best.intensity! / scale, 4) +
                  "."
            }
            result={
              row.intensity === best.intensity
                ? "Niedrigster Verbrauch"
                : best.intensity
                  ? num((row.intensity! / best.intensity - 1) * 100, 1) + " % mehr"
                  : quantity(amount) + " mehr"
            }
            caption={best.intensity === 0 ? "im Messzeitraum" : "pro " + basis + " im Vergleich"}
          >
            {quantity(best.amount)} ÷ {num(best.size)} {countedBasis(basis, best.size)} ×{" "}
            {sizeLabel} ≈ {quantity((best.intensity! / scale) * size)}.{" "}
            {best.intensity! > 0 && (
              <>
                ({num(row.intensity! / scale, 4)} ÷ {num(best.intensity! / scale, 4)} − 1) × 100 %.
              </>
            )}{" "}
            Auslastung und Ausstattung vergleichen.
          </Advice>
        )}
        {!water && row.best && row.delta !== null && row.delta > 0 && amount !== null && (
          <Advice
            icon={Tags}
            title={
              "Strompreis vergleichen · " +
              row.best.site.name +
              " zahlt " +
              num(row.best.rate, 5) +
              " €/kWh"
            }
            info={
              "Bei gleichen Vertragskonditionen wären " +
              num(row.delta, 5) +
              " € je kWh weniger möglich."
            }
            result={euro(amount * row.delta)}
            caption="im Messzeitraum"
          >
            {quantity(amount)} × ({num(rate, 5)} − {num(row.best.rate, 5)}) €/kWh. Vertragslaufzeit
            und Grundpreis prüfen. Diese Alternative wird nicht zur Gesamtsumme addiert.
          </Advice>
        )}
        {full && saving !== null && saving > 0 && (
          <Advice
            icon={CalendarDays}
            title="Hochrechnung des Mehrverbrauchs"
            info={"Bei gleichbleibendem Mehrverbrauch gegenüber " + best?.site.name + "."}
            result={euro(saving * 12)}
            caption="pro Jahr"
          >
            {euro(saving)} × 12 Monate. Die Gesamtübersicht verwendet den Mittelwert aller gewählten
            Monate.
          </Advice>
        )}
        {saving === null && (
          <p>
            {expected === null
              ? row.reason || "Für den Vergleich fehlen passende Ablesungen."
              : "Bitte den Preis unter Einstellungen → Kennzahlen hinterlegen."}
          </p>
        )}
      </section>
    </>
  );
}
