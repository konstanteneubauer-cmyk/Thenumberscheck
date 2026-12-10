import { money } from "@/lib/savings-overview";
import { countedUnit } from "@/lib/material-unit";
import { priceNumber } from "@/lib/utility-prices";
import { MouseHint } from "@/components/ui/tooltip";
import { countedBasis, type ComparisonSite } from "@/lib/site-comparison";

const euros = new Intl.NumberFormat("de-DE", { style: "currency", currency: "EUR" });
const quantity = new Intl.NumberFormat("de-DE", { maximumFractionDigits: 2 });
const percent = new Intl.NumberFormat("de-DE", { style: "percent", maximumFractionDigits: 1 });
const precise = new Intl.NumberFormat("de-DE", { maximumFractionDigits: 5 });

export function MonthlyExcess({
  monthLabel,
  price,
  isMaterial,
  unit,
  size,
  actual,
  basis,
  site,
  peers,
  scale,
}: {
  site: ComparisonSite;
  peers: { id: string; name: string; amount: number; size: number }[];
  scale: number;
  monthLabel: string;
  actual: number;
  basis: string;
  price: string;
  isMaterial?: boolean;
  unit: string;
  size: number;
}) {
  const displayAmount = (value: number) =>
    quantity.format(value) + " " + (isMaterial ? countedUnit(value, unit) : unit);
  const rate = priceNumber(price);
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
      : precise.format(own) + " " + countedUnit(own, unit);
  const summary = isLeader
    ? "Niedrigster Verbrauch pro " + basis
    : site.name + " verbraucht " + difference + " mehr pro " + basis;
  const selected = ranked.find((peer) => peer.id === site.id);
  const comparisonPair = selected && selected !== best ? [selected, best] : [best];
  const comparisonHint = (peersToShow: typeof ranked, showBasis = false) => (
    <div className="comparison-calculation">
      <h3>Vergleich mit {best.name}</h3>
      {peersToShow.map((peer) => (
        <section key={peer.id}>
          <b>{showBasis ? `Verbrauch ${peer.name} pro ${basis}` : peer.name}</b>
          <div>
            {displayAmount(peer.usage)} ÷ {quantity.format(peer.size)}{" "}
            {countedBasis(basis, peer.size)} ≈ {precise.format(peer.intensity)} {unit}/{basis}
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
  );
  const expected = isLeader ? actual : best.intensity * size;
  const excess = Math.max(0, actual - expected);
  const monthly = excess === 0 ? 0 : rate === null ? null : money(excess * rate);
  const annual = monthly === null ? "–" : euros.format(monthly * 12);
  return (
    <div className="monthly-excess">
      <div>
        <span>
          {isMaterial
            ? "Geringster Verbrauch (geschätzt)"
            : leaders.length > 1
              ? "Sparsamste Standorte"
              : "Sparsamster Standort"}
        </span>
        <MouseHint content={comparisonHint(ranked)}>
          <strong>{leaders.map((peer) => peer.name).join(", ")}</strong>
        </MouseHint>
        <small>
          {precise.format(best.intensity)} {countedUnit(best.intensity, unit)} pro {basis}
        </small>
      </div>
      <div>
        <span>Mehrkosten gegenüber {best.name}</span>
        <MouseHint
          content={
            <div className="comparison-calculation">
              <h3>Mehrkosten im {monthLabel}</h3>
              <section>
                <b>Verbrauch {site.name}</b>
                <div>{displayAmount(actual)}</div>
              </section>
              <section>
                <b>
                  Verbrauch {best.name} · auf {quantity.format(size)} {countedBasis(basis, size)}{" "}
                  umgerechnet
                </b>
                <div>{displayAmount(expected)}</div>
              </section>
              <section>
                <b>Mehrverbrauch</b>
                <div>
                  {displayAmount(actual)} − {displayAmount(expected)} ≈ {displayAmount(excess)}
                </div>
              </section>
              <footer>
                Mehrkosten
                <strong>
                  {rate === null ? (
                    excess === 0 ? (
                      euros.format(0)
                    ) : (
                      "Preis fehlt"
                    )
                  ) : (
                    <>
                      {displayAmount(excess)} × {price.replace(".", ",")} €/{countedUnit(1, unit)} ≈{" "}
                      {euros.format(monthly!)}
                    </>
                  )}
                </strong>
              </footer>
            </div>
          }
        >
          <span className="monthly-cost-trigger">
            <strong>{monthly === null ? "–" : euros.format(monthly)}</strong>
            <small>
              {displayAmount(excess)}
              {rate !== null
                ? " × " + price.replace(".", ",") + " €/" + countedUnit(1, unit)
                : excess > 0
                  ? " · Preis fehlt"
                  : ""}
            </small>
          </span>
        </MouseHint>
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
                        {displayAmount(excess)} × {price.replace(".", ",")} €/{countedUnit(1, unit)}{" "}
                        ≈ {euros.format(monthly)}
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
        <span>Verbrauch gegenüber dem sparsamsten Standort</span>
        <MouseHint content={comparisonHint(comparisonPair, true)}>
          <strong>
            {isLeader
              ? "Niedrigster Verbrauch"
              : best.intensity === 0
                ? precise.format(own) + " " + countedUnit(own, unit) + " mehr"
                : difference + " höherer Verbrauch"}
          </strong>
        </MouseHint>
        <small>
          pro {basis}
          {isLeader
            ? leaders.length > 1
              ? " · gleichauf mit " +
                leaders
                  .filter((peer) => peer.id !== site.id)
                  .map((peer) => peer.name)
                  .join(", ")
              : " im Standortvergleich"
            : " gegenüber " + best.name}
        </small>
      </div>
    </div>
  );
}
