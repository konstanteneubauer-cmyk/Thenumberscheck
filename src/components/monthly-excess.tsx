import { useState, useSyncExternalStore } from "react";
import { MouseHint } from "@/components/ui/tooltip";
import type { ReadingDetail } from "@/lib/site-history";

const euros = new Intl.NumberFormat("de-DE", { style: "currency", currency: "EUR" });
const quantity = new Intl.NumberFormat("de-DE", { maximumFractionDigits: 2 });
const eventName = "comparison-rate-changed";
function subscribe(refresh: () => void) {
  window.addEventListener(eventName, refresh);
  window.addEventListener("storage", refresh);
  return () => {
    window.removeEventListener(eventName, refresh);
    window.removeEventListener("storage", refresh);
  };
}

export function usagePattern(entries: ReadingDetail[], size: number) {
  let longest = 0;
  let run = 0;
  let elevated = 0;
  let compared = 0;
  // The first reading starts the month tile's measured period.
  for (const row of entries.slice(1)) {
    if (row.amount === null || row.reference === null) {
      run = 0;
      continue;
    }
    compared++;
    if (row.amount > row.reference * size + 1e-9) {
      elevated++;
      longest = Math.max(longest, ++run);
    } else {
      run = 0;
    }
  }
  if (longest >= 2) return ["Anhaltend", longest + " Ableseintervalle in Folge über dem Standortvergleich"];
  if (!compared || compared < entries.length - 1) return ["Noch offen", "Zu wenige vergleichbare Ablesungen"];
  if (!elevated) return ["Kein Mehrverbrauch", ""];
  if (compared === 1) return ["Noch offen", "Ein vergleichbares Ableseintervall"];
  if (elevated === 1) return ["Einmalig", "Ein Ableseintervall über dem Standortvergleich"];
  return ["Wiederholt", elevated + " einzelne Ableseintervalle über dem Standortvergleich"];
}

export function MonthlyExcess({ monthLabel, rateKey, unit, excess, entries, size, actual, expected, basis, terms, total, totalSize }: {
  terms: string[]; total: number; totalSize: number;
  monthLabel: string; actual: number; expected: number; basis: string;
  rateKey: string; unit: string; excess: number; entries: ReadingDetail[]; size: number;
}) {
  const [fallback, setFallback] = useState("");
  const price = useSyncExternalStore(subscribe, () => {
    try { return localStorage.getItem(rateKey) ?? ""; } catch { return fallback; }
  }, () => "");
  const rate = /^\d+(?:[.,]\d+)?$/.test(price) ? Number(price.replace(",", ".")) : NaN;
  const valid = Number.isFinite(rate) && rate > 0;
  const totalText = total.toLocaleString("de-DE", { maximumFractionDigits: 12 });
  const referenceRate = new Intl.NumberFormat("de-DE", { maximumFractionDigits: 4 }).format(total / totalSize);
  const [pattern, duration] = usagePattern(entries, size);
  return (
    <div className="monthly-excess">
      <div>
        <span>Mehrkosten im Standortvergleich</span>
        <strong>{excess === 0 || valid ? euros.format(excess === 0 ? 0 : excess * rate) : "–"}</strong>
        <label><MouseHint content={
          <div className="comparison-calculation">
            <h3>Mehrverbrauch</h3>
            <section><b>Verbrauch am Standort für {monthLabel}</b><div>{quantity.format(actual)} {unit}</div></section>
            <section><b>Durchschnitt der {terms.length} Standorte</b>
              <div>{terms.join(" + ")} = {totalText} {unit}</div>
              <div>{totalText} {unit} ÷ {quantity.format(totalSize)} {basis} {basis === "m²" ? "Gesamtfläche" : "Gesamtkapazität"} ≈ {referenceRate} {unit} pro {basis}</div>
            </section>
            <section><b>Vergleichswert für diesen Standort</b>
              <div>{referenceRate} {unit} pro {basis} × {quantity.format(size)} {basis} ≈ {quantity.format(expected)} {unit}</div>
            </section>
            <footer>Mehrverbrauch über dem Vergleichswert
              <strong>{quantity.format(actual)} {unit} − {quantity.format(expected)} {unit} ≈ {quantity.format(actual - expected)} {unit}</strong>
              {actual < expected && <div>Angesetzter Mehrverbrauch: 0 {unit}</div>}
            </footer>
          </div>
        }><span>{quantity.format(excess)} {unit}</span></MouseHint> × <input
          aria-label={"Arbeitspreis in Euro pro " + unit} inputMode="decimal" placeholder="Preis"
          value={price} onChange={(event) => {
            const value = event.target.value;
            setFallback(value);
            try { localStorage.setItem(rateKey, value); } catch { /* Use component state. */ }
            window.dispatchEvent(new Event(eventName));
          }}
        /> €/{unit}</label>
      </div>
      <div><span>Einmalig oder anhaltend?</span><strong>{pattern}</strong><small>{duration}</small></div>
    </div>
  );
}
