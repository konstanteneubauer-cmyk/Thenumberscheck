import { useAdminCompanyView } from "@/components/admin-company-view";
import { Warehouse } from "lucide-react";
import { Advice, euro } from "./savings-ui";
import type { ComparisonMetric } from "@/lib/site-comparison";
import { countedStockValue } from "@/lib/stock-valuation";
import { countedUnit } from "@/lib/material-unit";
import { operand, unitPrice } from "@/lib/calculation-format";
import type { Settings } from "@/lib/savings-overview";
import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { savingsDay } from "@/lib/savings";
import { stockAdvice, type StockCount } from "@/lib/stock-advice";
import { Button } from "@/components/ui/button";

async function loadStockAdvice(companyId: string, today: string) {
  const { data: sites, error } = await supabase
    .from("branches")
    .select("id,name")
    .eq("company_id", companyId);
  if (error) throw error;
  const counts: StockCount[] = [];
  const since = new Date(Date.parse(today) - 180 * 86400000).toISOString();
  for (const site of sites) {
    for (let offset = 0; ; offset += 500) {
      const { data, error } = await supabase
        .from("readings")
        .select("material_id,materials(name,active,unit),unit,value,recorded_at")
        .eq("branch_id", site.id)
        .eq("reading_type", "betriebsmittel")
        .gte("recorded_at", since)
        .lte("recorded_at", new Date().toISOString())
        .order("recorded_at")
        .order("created_at")
        .order("id")
        .range(offset, offset + 499);
      if (error) throw error;
      for (const row of data) {
        if (row.material_id && row.materials?.active)
          counts.push({
            site: site.id,
            material: row.material_id,
            name: row.materials.name,
            unit: row.unit,
            currentUnit: row.materials.unit,
            recorded_at: row.recorded_at,
            value: Number(row.value),
            day: savingsDay(new Date(row.recorded_at)),
          });
      }
      if (data.length < 500) break;
    }
  }
  return {
    rows: stockAdvice(counts, today),
    names: new Map(sites.map((site) => [site.id, site.name])),
  };
}

export function StockAdvicePanel({
  companyId,
  settings,
}: {
  companyId: string;
  settings: Settings & { readingPlan: { materials: ComparisonMetric[] } };
}) {
  const metrics = settings.readingPlan.materials;
  const today = savingsDay(new Date());
  const adminView = useAdminCompanyView();
  const query = useQuery({
    queryKey: ["stock-advice", companyId, today],
    queryFn: () => loadStockAdvice(companyId, today),
    enabled: metrics.length > 0,
    refetchInterval: adminView ? 15_000 : 60_000,
  });
  if (!metrics.length) return null;
  const data = query.data;
  if (query.isError)
    return (
      <p role="alert">
        Lagerbestände konnten nicht geladen werden.{" "}
        <Button onClick={() => query.refetch()}>Erneut versuchen</Button>
      </p>
    );
  if (!data) return <p>Lagerbestände werden geprüft …</p>;
  return (
    <>
      {data.rows.map(({ last, duration, destinations }) => {
        const metric = metrics.find((m) => m.id === last.material);
        if (!metric || countedUnit(1, metric.unit) !== countedUnit(1, last.unit)) return null;
        const { rate, value } = countedStockValue(settings, last.site, last.material, last);
        const count = operand(last.value) + " " + countedUnit(last.value, last.unit);
        const transfer = destinations.length
          ? " Nullbestand in " +
            destinations.map((id) => data.names.get(id)).join(", ") +
            ". Bei Bedarf zuerst umlagern."
          : " Vorerst nicht nachbestellen.";
        return (
          <Advice
            key={last.site + last.material}
            icon={Warehouse}
            title={"Nachbestellung prüfen · " + last.name}
            info={
              data.names.get(last.site) +
              " meldet seit " +
              duration +
              " Tagen " +
              count +
              "." +
              transfer
            }
            result={value === null ? count : euro(value)}
            caption={value === null ? "Bestand" : "Lagerwert"}
          >
            {rate !== null && (
              <p>
                {count} × {unitPrice(rate)} je {countedUnit(1, last.unit)}
              </p>
            )}
            Mindestens vier Zähltage über 90 Tage mit unverändertem Bestand. Letzte Zählung
            höchstens 35 Tage zurück. Bitte Bestand und Bedarf vor der nächsten Bestellung prüfen.
          </Advice>
        );
      })}
      {!data.rows.length && (
        <p className="sp-muted">Aktuell kein Hinweis auf unveränderte Bestände über 90 Tage.</p>
      )}
    </>
  );
}
