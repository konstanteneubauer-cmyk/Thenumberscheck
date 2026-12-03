import { SavingsMeasurePanel } from "@/components/savings-measure-panel";
import { StockAdvicePanel } from "@/components/stock-advice-panel";
import { CompanySignature } from "@/components/company-signature";
import { SignOutButton } from "@/components/sign-out-button";
import { createFileRoute, Link, redirect } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { AppShell } from "@/components/app-shell";
import { Button } from "@/components/ui/button";
import { checkAccountAccess } from "@/lib/account-auth";
import { supabase } from "@/integrations/supabase/client";
import { compareSavings, meterUnit, savingsDay, savingsMonthWindow, type MeterPoint } from "@/lib/savings";

export const Route = createFileRoute("/sparpotential")({
  ssr: false,
  head: () => ({ meta: [{ title: "Sparpotential · TheNumbersCheck" }] }),
  beforeLoad: async () => {
    const access = await checkAccountAccess();
    if (access.kind === "admin") throw redirect({ to: "/administrator/unternehmen" });
    if (access.kind !== "company_member") throw redirect({ to: "/anmelden" });
    if (access.role !== "leitung") throw redirect({ to: "/ablesung" });
    return { access };
  },
  component: SavingsPage,
});

async function loadComparison(companyId: string, month: string) {
  const { data: branches, error } = await supabase.from("branches").select("id,name,area_sqm").eq("company_id", companyId);
  if (error) throw error;
  if (branches.length < 2) return { count: branches.length, results: [] };
  const { queryFrom, queryUntil } = savingsMonthWindow(month);
  const readings: MeterPoint[] = [];
  for (const branch of branches) {
    for (let offset = 0; ; offset += 500) {
      const { data, error: readError } = await supabase.from("readings")
        .select("branch_id,reading_type,unit,value,recorded_at").eq("branch_id", branch.id)
        .in("reading_type", ["strom", "wasser"]).gte("recorded_at", queryFrom)
        .lt("recorded_at", queryUntil).order("recorded_at").order("id").range(offset, offset + 499);
      if (readError) throw readError;
      readings.push(...data);
      if (data.length < 500) break;
    }
  }
  return { count: branches.length, results: compareSavings(branches, readings, month) };
}

const format = new Intl.NumberFormat("de-DE", { maximumFractionDigits: 2 });
const euros = new Intl.NumberFormat("de-DE", { style: "currency", currency: "EUR" });
function shortDate(day: string) { return day.split("-").reverse().join("."); }

function SavingsPage() {
  const { access } = Route.useRouteContext();
  const currentMonth = savingsDay(new Date()).slice(0,7);
  const [month, setMonth] = useState(() => {
    const lastMonth = new Date(`${currentMonth}-01T00:00:00Z`);
    lastMonth.setUTCMonth(lastMonth.getUTCMonth() - 1);
    return lastMonth.toISOString().slice(0, 7);
  });
  const query = useQuery({ queryKey: ["savings", access.companyId, month], queryFn: () => loadComparison(access.companyId, month) });
  const results = query.data?.results ?? [];
  const opportunities = results.filter(row => row.potential >= 0.01);
  return <AppShell>
    <header className="dashboard-header"><div className="page-heading"><h1>Sparpotential</h1><CompanySignature name={access.companyName} /></div>
      <label className="setup-field">Verbrauchsmonat<input type="month" value={month} max={currentMonth}
        onChange={event => { const value = event.target.value; if (/^[0-9]{4}-(0[1-9]|1[0-2])$/.test(value) && value <= currentMonth) setMonth(value); }} /></label>
      <SignOutButton />
      </header>
    {query.isPending ? <p role="status">Ablesungen werden verglichen …</p> : query.isError ?
      <div role="alert" className="report-panel">Die Vergleichsdaten konnten nicht geladen werden. <Button variant="outline" onClick={() => query.refetch()}>Erneut versuchen</Button></div> :
      <section className="report-panel"><h2>Wo lohnt sich ein Blick?</h2>
        {!results.length ? <><p>Noch kein Vergleich für diesen Monat möglich. Erfasst sind {query.data?.count} Standorte.</p>
          <p>Für mindestens zwei Standorte brauchen wir die Fläche und je einen eindeutigen Zählerstand am 1. des gewählten Monats und am 1. des Folgemonats.</p>
          <Button variant="gold" asChild><Link to="/ablesungen">Zu den Ablesungen</Link></Button></> :
          !opportunities.length ? <p>In den vergleichbaren Zeiträumen ergibt sich kein messbarer Mehrverbrauch gegenüber dem Median.</p> :
          <><p>So viel weniger hätten die Standorte verbraucht, wenn ihr Verbrauch pro m² und Tag dem Median der Vergleichsgruppe entsprochen hätte.</p>
          {opportunities.map(row => <article className="my-4 rounded-xl border p-4" key={[row.branch.id,row.meter,row.from,row.to].join(":")}>
            <h3 className="font-heading text-xl font-bold">{row.branch.name} · {row.meter === "strom" ? "Strom" : "Wasser"}</h3>
            <strong className="text-2xl">{format.format(row.potential)} {meterUnit[row.meter]}</strong>
            <p>{format.format(row.relative * 100)} % über dem Median · {row.peers} Standorte · {shortDate(row.from)} bis {shortDate(row.to)}</p>
            <EuroEstimate unit={meterUnit[row.meter]} quantity={row.potential} />
          </article>)}</>}
        <details className="mt-4"><summary>Wie wird das berechnet?</summary>
          <p>TNC vergleicht vollständige Verbrauchsmonate nach Berliner Kalenderdatum. Eine Ablesung am 1. des Folgemonats schließt den gewählten Monat ab. Kurze Zeiträume und unplausible Zählerverläufe werden nicht als Monatsverbrauch gewertet. Der Median ist der mittlere Verbrauch pro m² und Tag. Öffnungszeiten, Auslastung und Ausstattung können Unterschiede erklären. Die Beträge sind rechnerische Potentiale.</p>
        </details>
      </section>}
    <StockAdvicePanel companyId={access.companyId} />
    <SavingsMeasurePanel company={access.companyId} key={access.companyId} />
  </AppShell>;
}

function EuroEstimate({ quantity, unit }: { quantity: number; unit: string }) {
  const [price, setPrice] = useState("");
  const rate = Number(price.replace(",", "."));
  return <details className="mt-3"><summary>Potential in Euro berechnen</summary>
    <label className="setup-field mt-2">Arbeitspreis in € pro {unit}
      <input inputMode="decimal" value={price} onChange={event => setPrice(event.target.value)} />
    </label>
    {price && <p aria-live="polite">{Number.isFinite(rate) && rate > 0
      ? euros.format(quantity * rate) + " rechnerisches Potential im Zeitraum" : "Bitte einen positiven Arbeitspreis eingeben."}</p>}
  </details>;
}
