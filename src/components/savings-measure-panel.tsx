import { Tags, Truck, ShoppingCart } from "lucide-react";
import { Advice } from "./savings-ui";
import { useQuery } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { loadMeasures } from "@/lib/savings-measure-data";
import {
  comparePurchasePrices,
  currentArticles,
  detectHiddenIncreases,
  suggestBundles,
} from "@/lib/savings-measures";
import { useHistoryMonth } from "@/hooks/use-history-month";
import { savingsDay } from "@/lib/savings";
import { operand, unitPrice } from "@/lib/calculation-format";
import { money } from "@/lib/savings-overview";

const number = (v: number) => v.toLocaleString("de-DE", { maximumFractionDigits: 4 });
const shownPrice = (value: number, other: number) =>
  number(value) === number(other) || (value > 0 && value < 0.0001) ? operand(value) : number(value);
const euros = (v: number) => v.toLocaleString("de-DE", { style: "currency", currency: "EUR" });
const date = (v: string) => v.slice(0, 10).split("-").reverse().join(".");
export function SavingsMeasurePanel({
  company,
  articles = [],
  activeArticles = [],
}: {
  company: string;
  articles?: string[];
  activeArticles?: string[];
}) {
  const current = useHistoryMonth();
  const query = useQuery({
    queryKey: ["savings-measures", company, current],
    queryFn: () => loadMeasures(company, current),
    refetchInterval: 60_000,
  });
  const data = query.data;
  if (!data || query.isError)
    return (
      <section className="report-panel">
        <h2>Einkauf</h2>
        {query.isError ? (
          <Button variant="outline" onClick={() => query.refetch()}>
            Daten erneut laden
          </Button>
        ) : (
          <p>Daten werden geladen …</p>
        )}
      </section>
    );
  const site = (id: string) => data.sites.find((s) => s.id === id)?.name ?? "Standort";
  const today = savingsDay(new Date());
  const currentArticle = currentArticles(articles, activeArticles);
  const purchases = data.purchases.filter((p) => p.purchased_on <= today && currentArticle(p));
  const bundles = suggestBundles(
    data.plans.filter((p) => p.window_end >= today && currentArticle(p)),
    data.quotes,
  );
  const hikes = detectHiddenIncreases(purchases);
  const comparisons = comparePurchasePrices(purchases);
  return (
    <section>
      {hikes.map((r, i) => (
        <Advice
          key={"h" + i}
          icon={Tags}
          title={"Versteckte Preiserhöhung · " + r.article}
          info={
            site(r.site) +
            " · " +
            r.supplier +
            " · " +
            shownPrice(r.before, r.after) +
            " € → " +
            shownPrice(r.after, r.before) +
            " € netto inkl. Versand" +
            (r.packChanged ? " · Packungsinhalt " + r.packBefore + " → " + r.packAfter : "")
          }
          result={(r.percent < 0.0001 ? "< 0,0001" : number(r.percent)) + " % teurer"}
          caption={"je " + r.unit}
        >
          ({operand(r.after)} ÷ {operand(r.before)} − 1) × 100 %. Vergleich vom {date(r.from)} bis{" "}
          {date(r.to)}. Packungsgröße und Preis prüfen.
        </Advice>
      ))}
      {bundles.map((r, i) => (
        <Advice
          key={"b" + i}
          icon={Truck}
          title={
            "Bestellungen bündeln · " +
            Array.from(new Set(r.orders.map((o) => site(o.branch_id)))).join(" und ")
          }
          info={r.orders[0]?.supplier + " · " + date(r.windowStart) + " bis " + date(r.windowEnd)}
          result={r.status === "saving" ? euros(money(r.saving)) : "Angebot fehlt"}
          caption="mögliche Ersparnis"
        >
          {r.status === "saving" ? (
            <>
              Einzelversand {unitPrice(r.separate)} − Sammelversand {unitPrice(r.shared)} −
              Verteilung {unitPrice(r.distribution)}. Lieferung an {site(r.hub)} prüfen.
            </>
          ) : (
            "Versandangebot und Verteilkosten ergänzen."
          )}
        </Advice>
      ))}
      {comparisons.map((r, i) => (
        <Advice
          key={"p" + i}
          icon={ShoppingCart}
          title={"Einkaufspreise vergleichen · " + r.article}
          info={
            site(r.site) +
            " zahlte " +
            shownPrice(r.unitPrice, r.bestUnitPrice) +
            " € je " +
            r.unit +
            ", " +
            site(r.bestSite) +
            " bei " +
            r.bestSupplier +
            " " +
            shownPrice(r.bestUnitPrice, r.unitPrice) +
            " € inkl. Versand."
          }
          result={euros(money(r.lastSaving))}
          caption="mögliche Ersparnis"
        >
          {operand(r.lastQuantity)} × ({operand(r.unitPrice)} € − {operand(r.bestUnitPrice)} €) bei
          gleicher Menge wie beim letzten Einkauf, netto inkl. Versand.
        </Advice>
      ))}
      {!hikes.length && !comparisons.length && !bundles.length && (
        <p className="sp-muted">
          Für Preisvergleiche und Sammelbestellungen vergleichbare Einkäufe und Bestellpläne
          erfassen.
        </p>
      )}
    </section>
  );
}
