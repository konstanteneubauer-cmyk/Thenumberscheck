import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { MouseHint } from "@/components/ui/tooltip";
import { countedUnit } from "@/lib/material-unit";
import { savingsDay } from "@/lib/savings";
import type { ComparisonMetric, ComparisonSite } from "@/lib/site-comparison";
import { loadComparisonReadings } from "@/lib/site-comparison-data";
import { meterMonth, stockMonth, stockUnitForMonth } from "@/lib/site-history";
import { branchPrice, priceNumber } from "@/lib/utility-prices";

const euros = new Intl.NumberFormat("de-DE", { style: "currency", currency: "EUR" });
const number = new Intl.NumberFormat("de-DE", { maximumFractionDigits: 3 });

function Tile({
  title,
  result,
  detail,
  formula,
}: {
  title: string;
  result: string;
  detail: string;
  formula: string | undefined;
}) {
  return (
    <div>
      <span>{title}</span>
      <MouseHint
        content={
          formula && (
            <div className="comparison-calculation">
              <h3>{title}</h3>
              <section>{formula}</section>
              <footer>
                {detail}
                <strong>{result}</strong>
              </footer>
            </div>
          )
        }
      >
        <strong>{result}</strong>
      </MouseHint>
      <small>{detail}</small>
    </div>
  );
}

export function MaterialSavings({
  userId,
  companyId,
  sites,
  materials,
  month,
}: {
  userId: string;
  companyId: string;
  sites: ComparisonSite[];
  materials: ComparisonMetric[];
  month: string;
}) {
  const [selected, setSelected] = useState("");
  const metric = materials.find((item) => item.id === selected) ?? materials[0]!;
  const readings = useQuery({
    queryKey: ["comparison-readings", userId, companyId, month, metric.id],
    queryFn: ({ signal }) => loadComparisonReadings(companyId, month, metric.id, signal),
    refetchInterval: 15000,
  });
  const samples = readings.data ?? [];
  const unit = stockUnitForMonth(samples, month, metric);
  const tariff = unit === metric.unit ? metric.tariff : metric.pastPrices?.[unit];
  const prices = sites.map((site) => ({ site, rate: priceNumber(branchPrice(tariff, site.id)) }));
  const available = prices
    .flatMap(({ site, rate }) => (rate === null ? [] : [{ site, rate }]))
    .sort((a, b) => a.rate - b.rate);
  const cheapest = available.length >= 2 ? available[0] : undefined;
  const stocks = stockMonth(samples, month, unit);
  const usage = meterMonth(sites, samples, month, { ...metric, unit });
  const amount = (n: number) => number.format(n) + " " + countedUnit(n, unit);
  return (
    <section className="report-panel mt-6">
      <h2>Betriebsmittel</h2>
      <label className="setup-field">
        Artikel
        <select value={metric.id} onChange={(event) => setSelected(event.target.value)}>
          {materials.map((item) => (
            <option key={item.id} value={item.id}>
              {item.label}
            </option>
          ))}
        </select>
      </label>
      {readings.isPending ? (
        <p>Bestände werden geladen …</p>
      ) : readings.isError ? (
        <p>Bestände konnten nicht geladen werden.</p>
      ) : (
        prices.map(({ site, rate }) => {
          const stock = stocks.get(site.id);
          const period = usage.get(site.id)?.measured;
          const days = period ? (Date.parse(period.to) - Date.parse(period.from)) / 86400000 : 0;
          const delta = rate !== null && cheapest ? rate - cheapest.rate : null;
          const comparison =
            delta === null
              ? rate === null
                ? "Preis fehlt"
                : "Vergleichspreis fehlt"
              : delta === 0
                ? "Günstigster Preis"
                : euros.format(delta) + " teurer";
          const reach =
            stock && stock.value === 0
              ? 0
              : stock && period && period.amount > 0 && days > 0
                ? (stock.value * days) / period.amount
                : null;
          const projected =
            period && days > 0 && delta !== null ? period.amount * delta * 12 : null;
          const date = stock
            ? savingsDay(new Date(stock.recorded_at)).split("-").reverse().join(".")
            : "";
          return (
            <article key={site.id} className="mt-5">
              <h3 className="mb-2 font-bold">
                {site.name}
                {date && " · Bestand am " + date}
              </h3>
              <div className="monthly-excess">
                <Tile
                  title="Einkaufspreis im Standortvergleich"
                  result={comparison}
                  detail={
                    rate === null
                      ? "Preis unter Kennzahlen festlegen"
                      : euros.format(rate) +
                        " je " +
                        countedUnit(1, unit) +
                        (cheapest && delta
                          ? " · " + cheapest.site.name + " " + euros.format(cheapest.rate)
                          : "")
                  }
                  formula={
                    rate !== null && cheapest
                      ? site.name +
                        " " +
                        euros.format(rate) +
                        " − " +
                        cheapest.site.name +
                        " " +
                        euros.format(cheapest.rate) +
                        " je " +
                        countedUnit(1, unit)
                      : undefined
                  }
                />
                <Tile
                  title="Einsparpotenzial beim Einkauf"
                  result={projected === null ? "–" : euros.format(projected) + " pro Jahr"}
                  detail={
                    projected === null
                      ? delta === null
                        ? comparison
                        : "Verbrauch nicht schätzbar"
                      : "Bei monatlich " + amount(period!.amount) + " (geschätzt)"
                  }
                  formula={
                    projected !== null && period && delta !== null
                      ? amount(period.amount) +
                        " × " +
                        euros.format(delta) +
                        " Preisunterschied je " +
                        countedUnit(1, unit) +
                        " × 12 Monate"
                      : undefined
                  }
                />
                <Tile
                  title="Voraussichtliche Bestandsreichweite"
                  result={
                    reach === null
                      ? "–"
                      : reach === 0
                        ? "0 Tage"
                        : reach < 1
                          ? "Unter einem Tag"
                          : "ca. " +
                            Math.round(reach) +
                            (Math.round(reach) === 1 ? " Tag" : " Tage")
                  }
                  detail={
                    !stock
                      ? "Kein Bestand erfasst"
                      : reach === null
                        ? "Verbrauch nicht abschätzbar"
                        : amount(stock.value) + " bei letzter Zählung"
                  }
                  formula={
                    reach !== null && stock && period && period.amount > 0 && days > 0
                      ? amount(stock.value) +
                        " ÷ " +
                        amount(period.amount) +
                        " × " +
                        days +
                        (days === 1 ? " Tag" : " Tage")
                      : undefined
                  }
                />
                <Tile
                  title="Gebundenes Kapital"
                  result={stock && rate !== null ? euros.format(stock.value * rate) : "–"}
                  detail={
                    !stock
                      ? "Kein Bestand erfasst"
                      : rate === null
                        ? "Preis fehlt"
                        : "Lagerwert bei letzter Zählung"
                  }
                  formula={
                    stock && rate !== null
                      ? amount(stock.value) +
                        " × " +
                        euros.format(rate) +
                        " je " +
                        countedUnit(1, unit)
                      : undefined
                  }
                />
              </div>
            </article>
          );
        })
      )}
    </section>
  );
}
