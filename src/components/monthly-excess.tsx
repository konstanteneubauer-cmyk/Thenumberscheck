import { decimalProduct, usageGap } from "@/lib/decimal-quantity";
import { money } from "@/lib/savings-overview";
import { operand } from "@/lib/calculation-format";
import { countedUnit } from "@/lib/material-unit";
import { priceNumber } from "@/lib/utility-prices";
import { MouseHint } from "@/components/ui/tooltip";
import { countedBasis, type ComparisonSite } from "@/lib/site-comparison";

const euros = new Intl.NumberFormat("de-DE", { style: "currency", currency: "EUR" });
const intensityFormat = new Intl.NumberFormat("de-DE", {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});
const percent = new Intl.NumberFormat("de-DE", { style: "percent", maximumFractionDigits: 1 });

export function MonthlyExcess({
  consumptionLabel,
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
  consumptionLabel: string;
  monthLabel: string;
  actual: number;
  basis: string;
  price: string;
  isMaterial?: boolean;
  unit: string;
  size: number;
}) {
  const displayAmount = (value: number) =>
    operand(value) + " " + (isMaterial ? countedUnit(value, unit) : unit);
  const rate = priceNumber(price);
  const ranked = peers
    .map((peer) => ({
      ...peer,
      usage: decimalProduct(peer.amount, 1 / scale),
      intensity: peer.amount / peer.size / scale,
    }))
    .sort((a, b) => a.intensity - b.intensity);
  const best = ranked[0]!;
  const leaders = ranked.filter(
    (peer) => usageGap(peer.usage, peer.size, best.usage, best.size) === 0,
  );
  const isLeader = leaders.some((peer) => peer.id === site.id);
  const selected = ranked.find((peer) => peer.id === site.id);
  const own = selected?.intensity ?? actual / size;
  const expected = isLeader ? actual : best.intensity * size;
  const excess = isLeader
    ? 0
    : Math.max(0, usageGap(selected?.usage ?? actual, size, best.usage, best.size));
  const monthly = excess < 1e-9 ? 0 : rate === null ? null : money(decimalProduct(excess, rate));
  const difference =
    expected <= 0
      ? operand(own) + " " + countedUnit(own, unit)
      : excess > 0 && excess / expected < 0.001
        ? "< 0,1 %"
        : percent.format(excess / expected);
  const summary = isLeader
    ? "Niedrigster Verbrauch pro " + basis
    : site.name + " verbraucht " + difference + " mehr pro " + basis;
  const comparisonPair = selected && selected !== best ? [selected, best] : [best];
  const comparisonHint = (showPercentage: boolean) => (
    <div className="comparison-calculation">
      <h3>Vergleich mit {best.name}</h3>
      {comparisonPair.map((peer) => (
        <section key={peer.id}>
          <b>
            Verbrauch {peer.name} pro {basis}
          </b>
          <div>
            {displayAmount(peer.usage)} ÷ {operand(peer.size)} {countedBasis(basis, peer.size)} ≈{" "}
            {operand(peer.intensity)} {unit}/{basis}
          </div>
        </section>
      ))}
      {showPercentage && (
        <footer>
          {!isLeader && best.intensity > 0 && (
            <div>
              {operand(own)} ÷ {operand(best.intensity)} × 100 % − 100 %
            </div>
          )}
          <strong>{summary}</strong>
        </footer>
      )}
    </div>
  );
  return (
    <div className="monthly-excess">
      <div>
        <span>
          {consumptionLabel} {site.name}
        </span>
        <MouseHint content={comparisonHint(false)} toggleOnPress>
          <strong>
            {intensityFormat.format(own)} {countedUnit(own, unit)} pro {basis}
          </strong>
        </MouseHint>
        <small>
          Niedrigster Verbrauch pro {basis}:{" "}
          {leaders.map((peer) => peer.name).join(", ")} mit {intensityFormat.format(best.intensity)}{" "}
          {countedUnit(best.intensity, unit)} pro {basis}
        </small>
      </div>
      <div>
        <span>Mehrkosten gegenüber {best.name}</span>
        <MouseHint
          toggleOnPress
          content={
            <div className="comparison-calculation">
              <h3>Mehrkosten im {monthLabel}</h3>
              <section>
                <b>Verbrauch {site.name}</b>
                <div>{displayAmount(actual)}</div>
              </section>
              <section>
                <b>
                  Verbrauch {best.name} · auf {operand(size)} {countedBasis(basis, size)}{" "}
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
                    monthly === 0 ? (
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
                : monthly === null
                  ? " · Preis fehlt"
                  : ""}
            </small>
          </span>
        </MouseHint>
      </div>
      <div>
        <span>Verbrauch gegenüber {best.name}</span>
        <MouseHint content={comparisonHint(true)} toggleOnPress>
          <strong>
            {isLeader
              ? "Niedrigster Verbrauch"
              : best.intensity === 0
                ? operand(own) + " " + countedUnit(own, unit) + " mehr"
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
