import { createFileRoute, Link } from "@tanstack/react-router";
import { useEffect, useMemo, useState } from "react";
import { ClipboardList, Droplets, Zap, Package, Info, QrCode, Save, Send, History, CheckCircle2, ArrowRight } from "lucide-react";
import { AppShell } from "@/components/app-shell";
import { Button } from "@/components/ui/button";
import { activeItems, emptyReport, getSelectedBranch, loadReport, loadReports, monthLabel, monthNow, previousReadings, saveReport, setSelectedBranch, validateReport, type ReportDraft } from "@/lib/reports";
import { loadSetup, type SetupState, type MetricItem } from "@/lib/setup";

export const Route = createFileRoute("/monatsmeldung")({
  head: () => ({ meta: [
    { title: "TheNumbersCheck – Monatsmeldung" },
    { name:"description", content:"Monatliche Verbrauchswerte je Standort lokal erfassen." },
  ] }),
  component: Monatsmeldung,
});

function Monatsmeldung() {
  const [setup, setSetup] = useState<SetupState | null>(null);
  const [ready, setReady] = useState(false);
  const [branchId, setBranchId] = useState("");
  const [month, setMonth] = useState(monthNow);
  const [report, setReport] = useState<ReportDraft | null>(null);
  const [submitted, setSubmitted] = useState(false);
  const [feedback, setFeedback] = useState("");
  const [errors, setErrors] = useState<Record<string,string>>({});

  useEffect(() => {
    const current = loadSetup();
    setSetup(current);
    if (current.status === "complete") {
      setBranchId(getSelectedBranch(current.branches.branches.map(b => b.id)));
    }
    setReady(true);
  }, []);
  useEffect(() => {
    if (!branchId) return;
    const existing = loadReport(branchId, month);
    setReport(existing ? { branchId: existing.branchId, month: existing.month, water: existing.water,
      electricity: existing.electricity, quantities: {...existing.quantities}, notes: existing.notes } :
      emptyReport(branchId,month));
    setSubmitted(existing?.status === "submitted");
    setErrors({});
    setFeedback("");
  }, [branchId,month]);

  const previous = useMemo(() => branchId ? previousReadings(loadReports(),branchId,month) :
    {water:null,electricity:null},[branchId,month,submitted]);

  if (!ready || !setup) return <AppShell><p className="loading-note">Monatsmeldung wird geladen …</p></AppShell>;
  if (setup.status !== "complete") return <AppShell><section className="setup-card dashboard-empty">
    <Info size={30}/><h1>Einrichtung zuerst abschließen</h1>
    <p>Bitte legen Sie Unternehmen, Standorte und Kennzahlen fest, bevor Sie eine Monatsmeldung erfassen.</p>
    <Button variant="gold" asChild><Link to={setup.status === "none" ? "/einrichtung" : setup.next}>Einrichtung öffnen<ArrowRight/></Link></Button>
  </section></AppShell>;
  const branches = setup.branches.branches;
  const branch = branches.find(b => b.id === branchId);
  const metrics = setup.metrics;
  const items = activeItems(metrics);
  const materials = items.filter(i => i.group === "betriebsmittel");
  const extra = items.filter(i => i.group === "zusatz");
  const saved = loadReport(branchId,month);
  const status = submitted ? "Abgesendet · nur lokal" : saved?.status === "draft" ? "In Bearbeitung" : "Offen";
  const update = (patch: Partial<ReportDraft>) => {
    if (submitted) return;
    setReport(p => p ? {...p,...patch} : p);
    setFeedback("");
    setErrors({});
  };
  const submit = (type: "draft" | "submitted") => {
    if (!report || submitted) return;
    if (type === "submitted") {
      const result = validateReport(report,metrics,previous);
      if (Object.keys(result).length) {setErrors(result);setFeedback("Bitte die markierten Felder korrigieren.");return;}
    }
    if (!saveReport(report,type)) {setFeedback("Speichern nicht möglich. Prüfen Sie den verfügbaren Browserspeicher.");return;}
    setErrors({});
    if (type === "submitted") setSubmitted(true);
    setFeedback(type === "submitted" ?
      "Monatsmeldung lokal abgeschlossen. Sie wurde noch NICHT an eine Zentrale übermittelt." :
      "Entwurf in diesem Browser gespeichert.");
  };
  const inputField = (id: "water" | "electricity", label: string, unit: string, icon: typeof Droplets) => {
    const Icon=icon;
    return <label className="report-field" key={id}><span className="report-field-label"><Icon size={17}/>{label} ({unit}) <span className="required">*</span></span>
      <input aria-label={label} inputMode="decimal" placeholder="Aktueller Zählerstand" value={report?.[id] ?? ""} disabled={submitted}
        aria-invalid={!!errors[id]} onChange={e => update({[id]:e.target.value})}/>
      <small>Vorheriger Stand: {previous[id] ?? "noch keiner vorhanden"}</small>
      {errors[id] && <span className="field-error" role="alert">{errors[id]}</span>}
    </label>;
  };
  const itemFields = (list: MetricItem[]) => <div className="report-grid">
    {list.map(item => <label className="report-field" key={item.id}>
      <span className="report-field-label">{item.name} ({item.unit}) <span className="required">*</span></span>
      <input aria-label={item.name} inputMode="decimal" placeholder="z. B. 0" disabled={submitted}
        aria-invalid={!!errors[item.id]} value={report?.quantities[item.id] ?? ""}
        onChange={e => update({quantities: {...report?.quantities,[item.id]:e.target.value}})}/>
      {errors[item.id] && <span className="field-error" role="alert">{errors[item.id]}</span>}
    </label>)}
  </div>;

  return <AppShell>
    <header className="page-heading report-heading">
      <div><h1>Monatsmeldung erfassen</h1><p>{branch?.name ?? "Standort"} · {branch?.city ?? ""} · {monthLabel(month)}</p></div>
      <span className={"report-status " + (submitted ? "is-submitted" : "is-draft")}>{submitted ? <CheckCircle2 size={16}/> : <ClipboardList size={16}/>} {status}</span>
    </header>
    <div className="report-prototype"><QrCode size={18}/><span>QR-Code, Benutzername und Passwort: für den späteren sicheren Standortzugang vorgesehen. Hier wählen Sie Ihre Teststandort selbst.</span></div>
    <div className="report-selectors">
      <label>Standort
        <select aria-label="Standort auswählen" value={branchId} onChange={e => {setSelectedBranch(e.target.value);setBranchId(e.target.value);}}>
          {branches.map(b => <option value={b.id} key={b.id}>{b.name} · {b.city}</option>)}
        </select>
      </label>
      <label>Berichtsmonat
        <input aria-label="Berichtsmonat" type="month" value={month} onChange={e => setMonth(e.target.value)}/>
      </label>
      <Button variant="outline" asChild><Link to="/verlauf"><History size={17}/>Verlauf ansehen</Link></Button>
    </div>
    <div className="report-note"><Info size={18}/>Dieser Prototyp speichert nur in diesem Browser. Es gibt noch keine zentrale Datenbank oder echte Benutzeranmeldung.</div>
    {report && <>
      {(metrics.groups.wasser || metrics.groups.strom) && <section className="report-panel">
        <h2><span className="report-icon"><Droplets/></span>Zählerstände</h2>
        <div className="report-grid">
          {metrics.groups.wasser && inputField("water","Wasserzähler","m³",Droplets)}
          {metrics.groups.strom && inputField("electricity","Stromzähler","kWh",Zap)}
        </div>
      </section>}
      {metrics.groups.betriebsmittel && <section className="report-panel">
        <h2><span className="report-icon"><Package/></span>Betriebsmittel</h2>
        {materials.length > 0 && <p className="muted">Bitte erfassen Sie die Menge in der angegebenen Einheit.</p>}
        {materials.length ? itemFields(materials) : <p className="muted">Keine Betriebsmittel aktiviert. Unter „Kennzahlen“ können Artikel ergänzt werden.</p>}
      </section>}
      {metrics.groups.zusatz && <section className="report-panel">
        <h2><span className="report-icon"><Package/></span>Zusatzartikel · {setup.company.industry}</h2>
        {extra.length ? itemFields(extra) : <p className="muted">Keine Zusatzartikel aktiviert.</p>}
      </section>}
      {items.some(item => ["Kartons","Pakete","Rollen","Stück","Flaschen"].includes(item.unit)) && <div className="report-rule">
        <Info size={19}/>Bitte nur ganze Kartons, Rollen oder Pakete erfassen. Angebrochene Kartons oder Pakete zählen nicht.
      </div>}
      <label className="report-field report-notes"><span className="report-field-label">Notiz / Besonderheiten</span>
        <textarea rows={3} maxLength={2000} placeholder="z. B. besondere Verbräuche oder Abweichungen …"
          value={report.notes} disabled={submitted} onChange={e => update({notes:e.target.value})}/>
        {errors["notes"] && <span className="field-error">{errors["notes"]}</span>}
      </label>
      {feedback && <p className="report-feedback" role="status">{feedback}</p>}
      {submitted ? <p className="report-locked"><CheckCircle2 size={19}/>Diese Monatsmeldung ist lokal abgeschlossen und schreibgeschützt. Für eine andere Meldung wählen Sie einen neuen Monat.</p> :
        <div className="report-actions">
          <Button variant="outline" onClick={() => submit("draft")}><Save size={17}/>Als Entwurf speichern</Button>
          <Button variant="gold" onClick={() => submit("submitted")}><Send size={17}/>Monatsmeldung abschließen</Button>
        </div>}
    </>}
  </AppShell>;
}
