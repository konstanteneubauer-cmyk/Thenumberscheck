import { createFileRoute, Link } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { ArrowLeft, ClipboardList, CheckCircle2, FilePenLine, History, Info, MapPin } from "lucide-react";
import { AppShell } from "@/components/app-shell";
import { Button } from "@/components/ui/button";
import { getSelectedBranch, monthLabel, reportsForBranch, setSelectedBranch, type MonthlyReport } from "@/lib/reports";
import { loadSetup, type SetupState } from "@/lib/setup";

export const Route = createFileRoute("/verlauf")({
  head: () => ({ meta: [
    { title:"TheNumbersCheck – Verlauf" },
    { name:"description", content:"Lokal gespeicherte Monatsmeldungen Ihres Standorts." },
  ] }),
  component: Verlauf,
});

function Verlauf() {
  const [setup,setSetup] = useState<SetupState|null>(null);
  const [ready,setReady] = useState(false);
  const [branchId,setBranchId] = useState("");
  const [records,setRecords] = useState<MonthlyReport[]>([]);
  const [expanded,setExpanded] = useState<string|null>(null);
  useEffect(() => {
    const current=loadSetup(); setSetup(current);setReady(true);
    if(current.status==="complete") setBranchId(getSelectedBranch(current.branches.branches.map(b=>b.id)));
  },[]);
  useEffect(() => { if (branchId) { setRecords(reportsForBranch(branchId)); setExpanded(null); } },[branchId]);
  if(!ready || !setup) return <AppShell><p className="loading-note">Verlauf wird geladen …</p></AppShell>;
  if(setup.status!=="complete") return <AppShell><div className="setup-card dashboard-empty"><Info/><h1>Noch kein Unternehmen eingerichtet</h1>
    <Button variant="gold" asChild><Link to={setup.status==="none"?"/einrichtung":setup.next}>Einrichtung öffnen</Link></Button>
  </div></AppShell>;
  const branches=setup.branches.branches;
  const branch=branches.find(b=>b.id===branchId);
  const items=setup.metrics.items.filter(i=>i.active && setup.metrics.groups[i.group]);
  return <AppShell>
    <header className="page-heading"><h1>Verlauf</h1><p>Gespeicherte Monatsmeldungen · {branch?.name ?? "Standort"}</p></header>
    <div className="report-selectors">
      <label>Standort
        <select aria-label="Standort auswählen" value={branchId} onChange={e=>{setSelectedBranch(e.target.value);setBranchId(e.target.value);}}>
          {branches.map(b=><option key={b.id} value={b.id}>{b.name} · {b.city}</option>)}
        </select>
      </label>
      <Button variant="outline" asChild><Link to="/monatsmeldung"><ArrowLeft size={17}/>Zur Monatsmeldung</Link></Button>
    </div>
    <div className="report-note"><Info size={18}/>Nur in diesem Browser gespeicherte Meldungen. Noch kein gemeinsamer Standortzugang und keine zentrale Übermittlung.</div>
    {!records.length ? <div className="report-panel report-empty"><History size={36}/>
      <h2>Noch keine Monatsmeldungen vorhanden</h2><p>Erfassen Sie zuerst einen Entwurf oder schließen Sie eine Meldung ab.</p>
      <Button variant="gold" asChild><Link to="/monatsmeldung">Erste Monatsmeldung erfassen</Link></Button>
    </div> : <div className="report-history">
      {records.map(r=><article key={r.branchId+"-"+r.month} className="report-panel report-history-item">
        <div className="report-history-title">
          <div className="report-history-heading"><ClipboardList size={23}/><div>
            <h2>{monthLabel(r.month)}</h2><p>Zuletzt gespeichert: {new Date(r.updatedAt).toLocaleString("de-DE")}</p>
          </div></div>
          <span className={"report-status "+(r.status==="submitted"?"is-submitted":"is-draft")}>
            {r.status==="submitted"?<CheckCircle2 size={16}/>:<FilePenLine size={16}/>}
            {r.status==="submitted"?"Abgesendet · lokal":"In Bearbeitung"}
          </span>
          <Button variant="outline" onClick={()=>setExpanded(expanded===r.month?null:r.month)} aria-expanded={expanded===r.month}>
            {expanded===r.month?"Schließen":"Details"}
          </Button>
        </div>
        {expanded===r.month && <div className="report-history-details">
          {setup.metrics.groups.wasser && <div><span>Wasserzähler</span><strong>{r.water || "–"} m³</strong></div>}
          {setup.metrics.groups.strom && <div><span>Stromzähler</span><strong>{r.electricity || "–"} kWh</strong></div>}
          {items.map(i=><div key={i.id}><span>{i.name}</span><strong>{r.quantities[i.id] || "–"} {i.unit}</strong></div>)}
          {r.notes && <p className="report-history-note">Notiz: {r.notes}</p>}
          {r.status==="draft" && <p className="report-history-note">Zum Bearbeiten unter „Monatsmeldung“ diesen Monat auswählen.</p>}
        </div>}
      </article>)}
    </div>}
  </AppShell>;
}
