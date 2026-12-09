import { priceNumber } from "@/lib/utility-prices";
import { MouseHint } from "@/components/ui/tooltip";
import type { ReadingDetail } from "@/lib/site-history";

const euros = new Intl.NumberFormat("de-DE", { style: "currency", currency: "EUR" });
const quantity = new Intl.NumberFormat("de-DE", { maximumFractionDigits: 2 });
const calendarDate = new Intl.DateTimeFormat("de-DE", { day: "numeric", month: "long", timeZone: "UTC" });

export function monthlyObservations(entries: ReadingDetail[], size: number) {
  // Start at the month's first reading, as the percentage tile does.
  const comparable = entries.slice(1).flatMap((row, i) => {
    if (row.amount === null || row.reference === null || !row.referenceTotals) return [];
    return [{
      from: entries[i]!.day,
      to: row.day,
      amount: row.amount,
      reference: row.reference,
      totals: row.referenceTotals,
      above: row.amount > row.reference * size + 1e-9,
    }];
  });
  const above = comparable.filter(interval => interval.above).length;
  const count = comparable.length;
  const readingLabel = count === 1 ? "Ablesung" : "Ablesungen";
  const comparison = `Bei ${above} von ${count} ${readingLabel} lag der Verbrauch über dem `;
  const period = entries.length >= 2
    ? Number(entries[0]!.day.slice(-2)) + ". bis " + calendarDate.format(new Date(entries.at(-1)!.day))
    : "";

  // Include every red row shown in this month's table, including a boundary reading.
  const first = entries.findIndex(row => row.highUsageDays !== null);
  const flagged = entries.filter(row => row.highUsageDays !== null).length;
  let outliers = "Keine auffällige Ablesung";
  if (flagged === 1) outliers = "1 auffällige Ablesung";
  if (flagged > 1) {
    const consecutive = entries.slice(first, first + flagged).every(row => row.highUsageDays !== null);
    outliers = flagged + " auffällige Ablesungen" + (consecutive ? " in Folge" : "");
  }
  const firstDate = first >= 0 ? "Erstmals am " + calendarDate.format(new Date(entries[first]!.day)) : "";
  return { comparison, comparable, period, outliers, firstDate };
}

export function MonthlyExcess({ monthLabel, price, unit, excess, entries, size, actual, expected, basis, terms, total, totalSize }: {
  terms: string[]; total: number; totalSize: number;
  monthLabel: string; actual: number; expected: number; basis: string;
  price: string; unit: string; excess: number; entries: ReadingDetail[]; size: number;
}) {
  const rate = priceNumber(price);
  const referenceRate = quantity.format(total / totalSize);
  const { comparison, comparable, period, outliers, firstDate } = monthlyObservations(entries, size);
  return (
    <div className="monthly-excess">
      <div>
        <span>Mehrkosten im Standortvergleich</span>
        <strong>{excess === 0 ? euros.format(0) : rate === null ? "–" : euros.format(excess * rate)}</strong>
        <small><MouseHint content={
          <div className="comparison-calculation">
            <h3>Mehrverbrauch</h3>
            <section><b>Verbrauch am Standort für {monthLabel}</b><div>{quantity.format(actual)} {unit}</div></section>
            <section><b>Durchschnitt der {terms.length} Standorte</b>
              <div>({terms.join(" + ")}) {unit} ÷ {quantity.format(totalSize)} {basis} {basis === "m²" ? "Gesamtfläche" : "Gesamtkapazität"} ≈ {referenceRate} {unit} pro {basis}</div>
            </section>
            <section><b>Vergleichswert für diesen Standort</b>
              <div>{referenceRate} {unit} pro {basis} × {quantity.format(size)} {basis} ≈ {quantity.format(expected)} {unit}</div>
            </section>
            <footer>Mehrverbrauch über dem Vergleichswert
              <strong>{quantity.format(actual)} {unit} − {quantity.format(expected)} {unit} ≈ {quantity.format(actual - expected)} {unit}</strong>
              {actual < expected && <div>Angesetzter Mehrverbrauch: 0 {unit}</div>}
            </footer>
          </div>
        }><span>{quantity.format(excess)} {unit}</span></MouseHint>{rate !== null && <> × {price.replace(".", ",")} €/{unit}</>}</small>
      </div>
      <div>
        <span>Verbrauch pro {basis} im Standortvergleich</span>
        <strong>
          {comparable.length === 0 ? "Kein vergleichbarer Zeitraum" : (
            <>{comparison}<MouseHint content={
              <div className="comparison-calculation">
                <h3>Standortdurchschnitt</h3>
                {comparable.map(({ from, to, amount, reference, totals, above }) => (
                  <section key={to}>
                    <b>{Number(from.slice(-2))}. bis {calendarDate.format(new Date(to))} · {totals.amounts.length} Standorte</b>
                    <div>({totals.amounts.map(value => quantity.format(value)).join(" + ")}) {unit} ÷ {quantity.format(totals.size)} {basis} {basis === "m²" ? "Gesamtfläche" : "Gesamtkapazität"} ≈ {quantity.format(reference)} {unit} pro {basis}</div>
                    <div>Eigener Verbrauch: {quantity.format(amount)} {unit} ÷ {quantity.format(size)} {basis} ≈ {quantity.format(amount / size)} {unit} pro {basis}</div>
                    <b>{above ? "Über dem Durchschnitt" : "Am oder unter dem Durchschnitt"}</b>
                  </section>
                ))}
                <footer>{monthLabel}<strong>{comparison}Standortdurchschnitt.</strong></footer>
              </div>
            }><span>Standortdurchschnitt</span></MouseHint>.</>
          )}
        </strong>
        <small>{period}</small>
      </div>
      <div>
        <span>Verbrauch im eigenen Standortverlauf</span>
        <strong>{outliers}</strong>
        {firstDate && <small>{firstDate}</small>}
      </div>
    </div>
  );
}
