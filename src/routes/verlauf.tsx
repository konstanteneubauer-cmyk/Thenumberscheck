import { countedUnit } from "@/lib/material-unit";
import { BranchSelect } from "@/components/branch-select";
import { createFileRoute, Link } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { ClipboardList, CheckCircle2, FilePenLine, History, Info } from "lucide-react";
import { ReportsLayout } from "@/components/reports-layout";
import { Button } from "@/components/ui/button";
import { getSelectedBranch, monthLabel, reportsForBranch, setSelectedBranch, type MonthlyReport } from "@/lib/reports";
import { loadSetup, type SetupState } from "@/lib/setup";

export const Route = createFileRoute("/verlauf")({
  head: () => ({ meta: [
    { title:"Meldungen · Verlauf · TheNumbersCheck" },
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
  if(!ready || !setup) return <ReportsLayout history><p className="loading-note">Verlauf wird geladen …</p></ReportsLayout>;
  if(setup.status!=="complete") return <ReportsLayout history><div className="setup-card dashboard-empty"><Info/><h2>Noch keine lokalen Monatsmeldungen verfügbar</h2>
    <Button variant="gold" asChild><Link to={setup.status==="none"?"/einrichtung":setup.next}>Einrichtung öffnen</Link></Button>
  </div></ReportsLayout>;
  const branches=setup.branches.branches;
  const branch=branches.find(b=>b.id===branchId);
  const items=setup.metrics.items.filter(i=>i.active && setup.metrics.groups[i.group]);
  return <ReportsLayout history>
    <header className="page-heading"><h2 className="font-heading text-2xl font-bold">Verlauf</h2><p>Gespeicherte Monatsmeldungen · {branch?.name ?? "Standort"}</p></header>
    <div className="report-selectors">
      <label>Standort
        <BranchSelect ariaLabel="Standort auswählen" branches={branches} value={branchId}
          onValueChange={id => { setSelectedBranch(id); setBranchId(id); }} />
      </label>
    </div>
    <div className="report-note"><Info size={18}/>Hier sehen Sie die in diesem Browser gespeicherten Monatsmeldungen.</div>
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
          {items.map(i=><div key={i.id}><span>{i.name}</span><strong>{r.quantities[i.id] || "–"} {countedUnit(Number(r.quantities[i.id]?.replace(",", ".")), i.unit)}</strong></div>)}
          {r.notes && <p className="report-history-note">Notiz: {r.notes}</p>}
          {r.status==="draft" && <p className="report-history-note">Zum Bearbeiten unter „Monatsmeldung“ diesen Monat auswählen.</p>}
        </div>}
      </article>)}
    </div>}
  </ReportsLayout>;
}
