import { Tags, Truck, ShoppingCart } from "lucide-react";
import { Advice } from "./savings-ui";
import { useState, type FormEvent } from "react";
import { useQuery } from "@tanstack/react-query";
import { BranchSelect } from "@/components/branch-select";
import { Button } from "@/components/ui/button";
import { supabase } from "@/integrations/supabase/client";
import { loadMeasures, meterHistory, type MeasureData } from "@/lib/savings-measure-data";
import {
  comparePurchasePrices,
  detectHiddenIncreases,
  suggestBundles,
  closureConsumption,
} from "@/lib/savings-measures";
import { savingsDay } from "@/lib/savings";

const number = (v: number) => v.toLocaleString("de-DE", { maximumFractionDigits: 4 });
const euros = (v: number) => v.toLocaleString("de-DE", { style: "currency", currency: "EUR" });
const date = (v: string) => v.slice(0, 10).split("-").reverse().join(".");
const modes = ["Einkauf", "Bestellplanung", "Versandangebot", "Schließzeit"] as const;
type Mode = (typeof modes)[number];
export function SavingsMeasurePanel({ company }: { company: string }) {
  const query = useQuery({
    queryKey: ["savings-measures", company],
    queryFn: () => loadMeasures(company),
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
  const bundles = suggestBundles(
    data.plans.filter((p) => p.window_end >= today),
    data.quotes,
  );
  const hikes = detectHiddenIncreases(data.purchases);
  const comparisons = comparePurchasePrices(data.purchases);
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
            number(r.before) +
            " € → " +
            number(r.after) +
            " € netto inkl. Versand" +
            (r.packChanged ? " · Packungsinhalt " + r.packBefore + " → " + r.packAfter : "")
          }
          result={number(r.percent) + " % teurer"}
          caption={"je " + r.unit}
        >
          ({number(r.after)} ÷ {number(r.before)} − 1) × 100 %. Vergleich vom {date(r.from)} bis{" "}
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
          result={r.status === "saving" ? euros(r.saving!) : "Angebot fehlt"}
          caption="mögliche Ersparnis"
        >
          {r.status === "saving" ? (
            <>
              Einzelversand {euros(r.separate!)} − Sammelversand {euros(r.shared!)} − Verteilung{" "}
              {euros(r.distribution!)}. Lieferung an {site(r.hub!)} prüfen.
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
            number(r.unitPrice) +
            " € je " +
            r.unit +
            ", " +
            site(r.bestSite) +
            " bei " +
            r.bestSupplier +
            " " +
            number(r.bestUnitPrice) +
            " € inkl. Versand."
          }
          result={euros(r.lastSaving)}
          caption="mögliche Ersparnis"
        >
          {number(r.lastQuantity)} × ({number(r.unitPrice)} € − {number(r.bestUnitPrice)} €) bei
          gleicher Menge wie beim letzten Einkauf, netto inkl. Versand.
        </Advice>
      ))}
      {!hikes.length && !comparisons.length && !bundles.length && (
        <p className="sp-muted">
          Für Preisvergleiche und Sammelbestellungen vergleichbare Einkäufe und Bestellpläne
          erfassen.
        </p>
      )}
      <details>
        <summary>Daten erfassen und offene Bestellungen verwalten</summary>
        <MeasureForm company={company} data={data} refresh={() => query.refetch()} />
        <details>
          <summary>Verbrauch während der Schließzeit</summary>
          {data.closures.flatMap((c) => {
            const r = closureConsumption({
              ...c,
              closed: c.closed ?? undefined,
              reopened: c.reopened ?? undefined,
            });
            if (r.status === "none") return [];
            return [
              <>
                {site(c.branch_id)} · {c.reading_type === "strom" ? "Strom" : "Wasser"} ·{" "}
                {date(c.closed?.recorded_at ?? "")}:{" "}
                {r.status === "consumption" ? (
                  <>
                    <strong>
                      {number(r.amount)} {r.unit}
                    </strong>{" "}
                    während der Schließzeit. Geplanten Betrieb prüfen.
                  </>
                ) : (
                  "Zählerverlauf prüfen."
                )}
              </>,
            ];
          })}
        </details>
      </details>
    </section>
  );
}

function Field({label,name,type="text",min,max}: {label:string;name:string;type?:string;min?:string;max?:string}) {
  return <label className="setup-field">{label}<input required name={name} type={type} min={min} max={max} maxLength={120} step={type==="number"?"any":undefined}/></label>;
}

function MeasureForm({company,data,refresh}: {company:string;data:MeasureData;refresh:()=>Promise<unknown>}) {
  const [mode,setMode]=useState<Mode>("Einkauf"), [site,setSite]=useState(""), [meter,setMeter]=useState("strom");
  const [busy,setBusy]=useState(false),[message,setMessage]=useState("");
  const meters=useQuery({queryKey:["closure-meters",company,site,meter],queryFn:()=>meterHistory(site,meter),enabled:mode==="Schließzeit"&&!!site});
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault(); if(busy)return;
    const form=e.currentTarget, values=new FormData(form);
    const val=(k:string)=>String(values.get(k)??"").trim(), num=(k:string)=>Number(val(k));
    setMessage("");setBusy(true);
    try {
      if(mode!=="Versandangebot"&&!site) throw new Error("Bitte Standort auswählen.");
      const base={company_id:company,branch_id:site};
      let result;
      if(mode==="Einkauf") result=await supabase.from("purchases").insert({...base,article:val("article"),supplier:val("supplier"),purchased_on:val("day"),pack_count:num("packs"),units_per_pack:num("units"),base_unit:val("unit"),price_total:num("price"),delivery_cost:num("shipping"),price_basis:"netto",vat_rate:0});
      else if(mode==="Bestellplanung") {
        if(val("end")<val("start")) throw new Error("Das Lieferende liegt vor dem Lieferbeginn.");
        result=await supabase.from("order_plans").insert({...base,article:val("article"),supplier:val("supplier"),quantity:num("amount"),unit:val("unit"),window_start:val("start"),window_end:val("end"),separate_shipping_cost:num("shipping"),distribution_cost:num("distribution")});
      } else if(mode==="Versandangebot") {
        const match=data.quotes.find(q=>q.supplier.trim().toLowerCase()===val("supplier").toLowerCase()&&q.unit.trim().toLowerCase()===val("unit").toLowerCase());
        const quote={company_id:company,supplier:val("supplier"),unit:val("unit"),shared_shipping_cost:num("shipping"),max_quantity:num("amount")};
        result=match?await supabase.from("supplier_shipping_quotes").update(quote).eq("company_id",company).eq("id",match.id):await supabase.from("supplier_shipping_quotes").insert(quote);
      } else {
        const start=meters.data?.find(r=>r.id===val("closed")),end=meters.data?.find(r=>r.id===val("reopened"));
        if(!start||!end||Date.parse(start.recorded_at)>=Date.parse(end.recorded_at)||start.unit!==end.unit) throw new Error("Bitte zwei zeitlich geordnete Ablesungen desselben Zählers auswählen.");
        result=await supabase.from("closure_periods").insert({...base,reading_type:meter,closed_reading_id:start.id,reopened_reading_id:end.id});
      }
      if(result.error) throw new Error("Speichern fehlgeschlagen. Bitte Angaben prüfen.");
      form.reset();await refresh();setMessage("Gespeichert.");
    } catch(err){setMessage(err instanceof Error?err.message:"Speichern fehlgeschlagen.");}finally{setBusy(false);}
  }
  async function complete(id:string){
    setBusy(true);
    try {const {error}=await supabase.from("order_plans").update({status:"erledigt"}).eq("company_id",company).eq("id",id);
      if(error) throw error; await refresh();setMessage("Bestellung abgeschlossen.");
    }catch{setMessage("Bestellung konnte nicht abgeschlossen werden.");}finally{setBusy(false);}
  }
  const today=savingsDay(new Date());
  return <div className="mt-4"><label className="setup-field">Eintrag<select value={mode} onChange={e=>{setMode(e.target.value as Mode);setMessage("");}}>{modes.map(m=><option key={m}>{m}</option>)}</select></label>
    <form key={mode} onSubmit={submit} className="setup-grid mt-3">
      {mode!=="Versandangebot"&&<label className="setup-field">Standort<BranchSelect branches={data.sites} value={site} onValueChange={setSite} ariaLabel="Standort"/></label>}
      {mode!=="Schließzeit"&&<Field name="supplier" label="Lieferant"/>}
      {(mode==="Einkauf"||mode==="Bestellplanung")&&<Field name="article" label="Artikel (einheitliche Bezeichnung)"/>}
      {mode!=="Schließzeit"&&<Field name="unit" label={mode==="Einkauf"?"Basiseinheit, z. B. Rolle":"Mengeneinheit, z. B. Karton"}/>}
      {mode==="Einkauf"&&<><Field name="day" type="date" max={today} label="Einkaufsdatum"/><Field name="packs" type="number" min="0.000001" label="Anzahl Packungen"/><Field name="units" type="number" min="0.000001" label="Basiseinheiten je Packung"/><Field name="price" type="number" min="0" label="Warenwert aller Packungen (€ netto)"/></>}
      {mode!=="Schließzeit"&&<Field name="shipping" type="number" min="0" label={mode==="Versandangebot"?"Gemeinsamer Versand (€ netto)":"Anteilige Versandkosten (€ netto)"}/>}
      {mode==="Bestellplanung"&&<><Field name="amount" type="number" min="0.000001" label="Bestellmenge"/><Field name="start" type="date" label="Lieferung frühestens"/><Field name="end" type="date" min={today} label="Lieferung spätestens"/><Field name="distribution" type="number" min="0" label="Weitertransport zu diesem Standort (€ netto)"/></>}
      {mode==="Versandangebot"&&<Field name="amount" type="number" min="0.000001" label="Versandangebot gültig bis Menge"/>}
      {mode==="Schließzeit"&&<><label className="setup-field">Zähler<select value={meter} onChange={e=>setMeter(e.target.value)}><option value="strom">Strom</option><option value="wasser">Wasser</option></select></label>
        {["closed","reopened"].map(k=><label className="setup-field" key={site+meter+k}>{k==="closed"?"Ablesung bei Schließung":"Ablesung bei Wiederöffnung"}<select name={k} required defaultValue=""><option value="">Ablesung auswählen</option>{meters.data?.map(r=><option key={r.id} value={r.id}>{new Date(r.recorded_at).toLocaleString("de-DE")} · {number(r.value)} {r.unit}</option>)}</select></label>)}
        {meters.isError&&<p role="alert">Ablesungen konnten nicht geladen werden.</p>}</>}
      <Button variant="gold" disabled={busy}>Speichern</Button>
    </form>
    {mode==="Bestellplanung"&&data.plans.map(p=><p className="my-2" key={p.id}>{data.sites.find(s=>s.id===p.branch_id)?.name} · {p.article} · {p.quantity} {p.unit} <Button variant="outline" disabled={busy} onClick={()=>complete(p.id)}>Erledigt</Button></p>)}
    {message&&<p role="status">{message}</p>}
  </div>;
}
