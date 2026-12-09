import { countedUnit } from "@/lib/material-unit";
import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { savingsDay } from "@/lib/savings";
import { stockAdvice, type StockCount } from "@/lib/stock-advice";
import { Button } from "@/components/ui/button";

async function loadStockAdvice(companyId: string, today: string) {
  const { data: sites, error } = await supabase.from("branches").select("id,name").eq("company_id", companyId);
  if (error) throw error;
  const counts: StockCount[] = [];
  const since = new Date(Date.parse(today) - 180 * 86400000).toISOString();
  for (const site of sites) {
    for (let offset = 0; ; offset += 500) {
      const { data, error } = await supabase.from("readings")
        .select("material_id,materials(name,active,unit),unit,value,recorded_at")
        .eq("branch_id", site.id).eq("reading_type", "betriebsmittel")
        .gte("recorded_at", since).lte("recorded_at", new Date().toISOString())
        .order("recorded_at").order("created_at").order("id").range(offset, offset + 499);
      if (error) throw error;
      for (const row of data) {
        if (row.material_id && row.materials?.active && row.unit === row.materials.unit) counts.push({
          site: site.id, material: row.material_id, name: row.materials.name, unit: row.unit,
          value: Number(row.value), day: savingsDay(new Date(row.recorded_at)),
        });
      }
      if (data.length < 500) break;
    }
  }
  return { rows: stockAdvice(counts, today), names: new Map(sites.map(site => [site.id, site.name])) };
}

export function StockAdvicePanel({ companyId }: { companyId: string }) {
  const today = savingsDay(new Date());
  const query = useQuery({ queryKey: ["stock-advice", companyId, today], queryFn: () => loadStockAdvice(companyId, today), refetchInterval: 60_000 });
  return <section className="report-panel">
    <h2>Nachbestellungen vermeiden</h2>
    <p className="mb-3">Aktueller Lagerbestand · unabhängig vom Verbrauchsmonat</p>
    {query.isError ? <p role="alert">Lagerbestände konnten nicht geladen werden. <Button variant="outline" onClick={() => query.refetch()}>Erneut versuchen</Button></p> :
      !query.data ? <p>Lagerbestände werden geprüft …</p> :
      !query.data.rows.length ? <p>Aktuell kein Hinweis aus den vorliegenden Zählungen.</p> :
      query.data.rows.map(({ last, duration, destinations }) => last && <article key={last.site + last.material} className="my-3 rounded-xl border p-4">
        <h3 className="font-heading text-xl font-bold">{query.data.names.get(last.site)} · {last.name}</h3>
        <p>Bei jeder Zählung über {duration} Tage: <strong>{last.value.toLocaleString("de-DE")} {countedUnit(last.value, last.unit)}</strong>.</p>
        <p><strong>Vorerst nicht nachbestellen.</strong> Bestand und Bedarf vor der nächsten Bestellung prüfen.</p>
        {destinations.length > 0 && <p>Zuletzt mit Nullbestand gemeldet: {destinations.map(id => query.data.names.get(id)).join(", ")}. Bei Bedarf zuerst umlagern.</p>}
      </article>)}
    <details className="mt-3"><summary>Wann erscheint ein Hinweis?</summary><p>Mindestens vier Zähltage über 90 Tage mit demselben positiven Bestand, höchstens 40 Tage zwischen Zählungen und die letzte höchstens 35 Tage zurück. Entnahmen und Lieferungen zwischen den Zählungen können sich ausgleichen.</p></details>
  </section>;
}
