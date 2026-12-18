import { useAdminCompanyView } from "@/components/admin-company-view";
import { Tags, Truck, ShoppingCart } from "lucide-react";
import { PurchaseEntry } from "./purchase-entry";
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
import { useBerlinDay } from "@/hooks/use-history-month";
import { useState } from "react";
import { operand, unitPrice } from "@/lib/calculation-format";
import { money } from "@/lib/savings-overview";

const number = (v: number) => v.toLocaleString("de-DE", { maximumFractionDigits: 4 });
const shownPrice = (value: number, other: number) =>
  number(value) === number(other) || (value > 0 && value < 0.0001) ? operand(value) : number(value);
const euros = (v: number) => v.toLocaleString("de-DE", { style: "currency", currency: "EUR" });
const date = (v: string) => v.slice(0, 10).split("-").reverse().join(".");
export function SavingsMeasurePanel({
  company,
  userId,
  activeUnits = [],
  articles = [],
  activeArticles = [],
}: {
  company: string;
  userId?: string;
  activeUnits?: string[];
  articles?: string[];
  activeArticles?: string[];
}) {
  const today = useBerlinDay();
  const current = today.slice(0, 7);
  const [loaded, setLoaded] = useState(false);
  const adminView = useAdminCompanyView();
  const query = useQuery({
    queryKey: ["savings-measures", company, current, userId],
    queryFn: () => loadMeasures(company, current),
    refetchInterval: adminView ? 15_000 : 60_000,
  });
  // Do not unmount an open form on rollover, or show expired orders from
  // a previous request while waiting for the new reporting window.
  if (!loaded && query.data) setLoaded(true);
  if (!loaded && !query.data)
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
  const data = query.data ?? { sites: [], purchases: [], plans: [], quotes: [], closures: [] };
  const site = (id: string) => data.sites.find((s) => s.id === id)?.name ?? "Standort";
  const currentArticle = currentArticles(articles, activeArticles);
  const purchases = data.purchases.filter((p) => p.purchased_on <= today && currentArticle(p));
  const bundles = suggestBundles(
    data.plans
      .filter((p) => p.window_end >= today && currentArticle(p))
      .map((plan) => (plan.window_start < today ? { ...plan, window_start: today } : plan)),
    data.quotes,
  );
  const hikes = detectHiddenIncreases(purchases);
  const comparisons = comparePurchasePrices(purchases);
  return (
    <section>
      {userId && (
        <fieldset className="min-w-0" disabled={!query.data}>
          <PurchaseEntry
            company={company}
            userId={userId}
            data={data}
            today={today}
            refresh={query.refetch}
            articles={activeArticles}
            units={activeUnits}
            allowed={currentArticle}
          />
        </fieldset>
      )}
      {query.isPending && <p role="status">Daten werden geladen …</p>}
      {query.isError && (
        <p role="alert">
          Aktualisierung fehlgeschlagen. Die angezeigten Daten können veraltet sein.{" "}
          <Button type="button" variant="outline" onClick={() => query.refetch()}>
            Erneut versuchen
          </Button>
        </p>
      )}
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
          <ul>
            {r.orders.map((order) => (
              <li key={order.id}>
                {site(order.branch_id)} · {order.article} · {operand(order.quantity)} {order.unit}
              </li>
            ))}
          </ul>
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
      {query.data && !query.isError && !hikes.length && !comparisons.length && !bundles.length && (
        <p className="sp-muted">
          {purchases.length < 2 && data.plans.length < 2
            ? "Für einen Vergleich bitte weitere Einkäufe oder Bestellpläne erfassen."
            : "Derzeit kein Preisvorteil für vergleichbare Einkäufe oder gemeinsame Bestellungen ermittelt."}
        </p>
      )}
    </section>
  );
}
