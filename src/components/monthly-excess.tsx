import { priceNumber } from "@/lib/utility-prices";
import { MouseHint } from "@/components/ui/tooltip";
import { countedBasis, type ComparisonSite, type Measured } from "@/lib/site-comparison";

const euros = new Intl.NumberFormat("de-DE", { style: "currency", currency: "EUR" });
const quantity = new Intl.NumberFormat("de-DE", { maximumFractionDigits: 2 });
const percent = new Intl.NumberFormat("de-DE", { style: "percent", maximumFractionDigits: 1 });
const precise = new Intl.NumberFormat("de-DE", { maximumFractionDigits: 5 });

function dailyUsage(period: Measured | null | undefined, scale: number) {
  if (!period) return null;
  const days = (Date.parse(period.to) - Date.parse(period.from)) / 86_400_000;
  if (days <= 0) return null;
  const amount = period.amount / scale;
  return { days, amount, daily: amount / days };
}

export function MonthlyExcess({
  monthLabel,
  price,
  unit,
  excess,
  size,
  actual,
  expected,
  basis,
  terms,
  total,
  totalSize,
  site,
  peers,
  scale,
  measured,
  previous,
  previousLabel,
}: {
  site: ComparisonSite;
  peers: { id: string; name: string; amount: number; size: number }[];
  scale: number;
  measured: Measured;
  previous: Measured | null | undefined;
  previousLabel: string;
  terms: string[];
  total: number;
  totalSize: number;
  monthLabel: string;
  actual: number;
  expected: number;
  basis: string;
  price: string;
  unit: string;
  excess: number;
  size: number;
}) {
  const rate = priceNumber(price);
  const referenceRate = quantity.format(total / totalSize);
  const averageFormula = (
    <div>
      ({terms.join(" + ")}) {unit} ÷ {quantity.format(totalSize)} {countedBasis(basis, totalSize)}{" "}
      {basis === "m²" ? "Gesamtfläche" : "Gesamtkapazität"} ≈ {referenceRate} {unit} pro {basis}
    </div>
  );
  const ranked = peers
    .map((peer) => ({
      ...peer,
      usage: peer.amount / scale,
      intensity: peer.amount / scale / peer.size,
    }))
    .sort((a, b) => a.intensity - b.intensity);
  const best = ranked[0]!;
  const leaders = ranked.filter((peer) => peer.intensity === best.intensity);
  const isLeader = leaders.some((peer) => peer.id === site.id);
  const own = actual / size;
  const difference =
    best.intensity > 0
      ? percent.format(own / best.intensity - 1)
      : quantity.format(own) + " " + unit;
  const summary = isLeader
    ? "Niedrigster Verbrauch pro " + basis
    : site.name + " verbraucht " + difference + " mehr pro " + basis;
  const current = dailyUsage(measured, scale);
  const prior = dailyUsage(previous, scale);
  const change = current && prior && prior.daily > 0 ? current.daily / prior.daily - 1 : null;
  const trend = change === null ? "–" : (change > 0 ? "+" : "") + percent.format(change);
  const monthly = excess === 0 ? 0 : rate === null ? null : Number((excess * rate).toFixed(2));
  const annual = monthly === null ? "–" : euros.format(monthly * 12);
  return (
    <div className="monthly-excess">
      <div>
        <span>{leaders.length > 1 ? "Sparsamste Standorte" : "Sparsamster Standort"}</span>
        <MouseHint
          content={
            <div className="comparison-calculation">
              <h3>Vergleich mit {best.name}</h3>
              {ranked.map((peer) => (
                <section key={peer.id}>
                  <b>{peer.name}</b>
                  <div>
                    {quantity.format(peer.usage)} {unit} ÷ {quantity.format(peer.size)} {countedBasis(basis, peer.size)} ≈{" "}
                    {precise.format(peer.intensity)} {unit}/{basis}
                  </div>
                </section>
              ))}
              <footer>
                {!isLeader && best.intensity > 0 && (
                  <div>
                    {precise.format(own)} ÷ {precise.format(best.intensity)} × 100 % − 100 %
                  </div>
                )}
                <strong>{summary}</strong>
              </footer>
            </div>
          }
        >
          <strong>{leaders.map((peer) => peer.name).join(", ")}</strong>
        </MouseHint>
        <small>{summary}</small>
      </div>
      <div>
        <span>Mehrkosten im Standortvergleich</span>
        <strong>
          {excess === 0 ? euros.format(0) : rate === null ? "–" : euros.format(excess * rate)}
        </strong>
        <small>
          <MouseHint
            content={
              <div className="comparison-calculation">
                <h3>Mehrverbrauch</h3>
                <section>
                  <b>Verbrauch am Standort für {monthLabel}</b>
                  <div>
                    {quantity.format(actual)} {unit}
                  </div>
                </section>
                <section>
                  <b>Durchschnitt der {terms.length} Standorte</b>
                  {averageFormula}
                </section>
                <section>
                  <b>Vergleichswert für diesen Standort</b>
                  <div>
                    {referenceRate} {unit} pro {basis} × {quantity.format(size)} {countedBasis(basis, size)} ≈{" "}
                    {quantity.format(expected)} {unit}
                  </div>
                </section>
                <footer>
                  Mehrverbrauch über dem Vergleichswert
                  <strong>
                    {quantity.format(actual)} {unit} − {quantity.format(expected)} {unit} ≈{" "}
                    {quantity.format(actual - expected)} {unit}
                  </strong>
                  {actual < expected && <div>Angesetzter Mehrverbrauch: 0 {unit}</div>}
                </footer>
              </div>
            }
          >
            <span>
              {quantity.format(excess)} {unit}
            </span>
          </MouseHint>
          {rate !== null && (
            <>
              {" "}
              × {price.replace(".", ",")} €/{unit}
            </>
          )}
        </small>
      </div>
      <div>
        <span>Mehrkosten pro Jahr</span>
        <MouseHint
          content={
            monthly !== null && (
              <div className="comparison-calculation">
                <h3>Hochrechnung</h3>
                <section>
                  <b>Mehrkosten im {monthLabel}</b>
                  <div>
                    {rate === null ? (
                      euros.format(monthly)
                    ) : (
                      <>
                        {quantity.format(excess)} {unit} × {price.replace(".", ",")} €/{unit} ≈{" "}
                        {euros.format(monthly)}
                      </>
                    )}
                  </div>
                </section>
                <section>
                  Wenn die Mehrkosten jeden Monat gleich bleiben
                  <div>{euros.format(monthly)} × 12 Monate</div>
                </section>
                <footer>
                  Geschätzte Mehrkosten<strong>{annual} pro Jahr</strong>
                </footer>
              </div>
            )
          }
        >
          <strong>{annual}</strong>
        </MouseHint>
        <small>{monthly === null ? "Preis fehlt" : "bei gleichbleibenden Mehrkosten"}</small>
      </div>
      <div>
        <span>Verbrauch zum Vormonat</span>
        <MouseHint
          content={
            current &&
            prior &&
            change !== null && (
              <div className="comparison-calculation">
                <h3>Vergleich mit {previousLabel}</h3>
                <section>
                  <b>{previousLabel}</b>
                  <div>
                    {quantity.format(prior.amount)} {unit} ÷ {prior.days}{" "}
                    {prior.days === 1 ? "Tag" : "Tage"} ≈ {precise.format(prior.daily)} {unit}/Tag
                  </div>
                </section>
                <section>
                  <b>{monthLabel}</b>
                  <div>
                    {quantity.format(current.amount)} {unit} ÷ {current.days}{" "}
                    {current.days === 1 ? "Tag" : "Tage"} ≈ {precise.format(current.daily)} {unit}
                    /Tag
                  </div>
                </section>
                <footer>
                  {precise.format(current.daily)} ÷ {precise.format(prior.daily)} × 100 % − 100 %
                  <strong>{trend} pro Tag</strong>
                </footer>
              </div>
            )
          }
        >
          <strong>{trend}</strong>
        </MouseHint>
        <small>
          {change === null ? "Kein Vergleich möglich" : "pro Tag gegenüber " + previousLabel}
        </small>
      </div>
    </div>
  );
}
