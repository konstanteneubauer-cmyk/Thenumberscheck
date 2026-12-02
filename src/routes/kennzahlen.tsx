import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { ArrowLeft, Check, Droplets, Info, Package, Plus, Sparkles, Trash2, Zap } from "lucide-react";
import { AppShell, SetupProgress } from "@/components/app-shell";
import { AccessStatusCard, CompanyBranchesView } from "@/components/cloud-workspace";
import { CompanySetupWizard } from "@/components/company-setup-wizard";
import { Button } from "@/components/ui/button";
import { supabase } from "@/integrations/supabase/client";
import { checkAccountAccess, type AccountAccess } from "@/lib/account-auth";
import { loadCompanySetup, type CompanySetupState } from "@/lib/company-setup";
import type { Company } from "@/lib/demo";
import { customItem, defaultMetrics, groupLabels, loadBranches, loadCompany, loadMetrics, markComplete, saveMetrics, units, validateBranches, validateMetrics, type MetricConfig, type MetricGroup, type MetricItem } from "@/lib/setup";

export const Route = createFileRoute("/kennzahlen")({ head: () => ({ meta: [{ title: "TheNumbersCheck – Kennzahlen festlegen" }, { name: "description", content: "Legen Sie fest, welche Verbräuche Ihre Standorte melden." }, { property: "og:title", content: "TheNumbersCheck – Kennzahlen" }, { property: "og:description", content: "Verbrauchswerte einfach festlegen." }, { property: "og:type", content: "website" }, { name: "twitter:card", content: "summary_large_image" }] }), component: Kennzahlen });

const icons = { strom: Zap, wasser: Droplets, betriebsmittel: Package, zusatz: Sparkles };

function Kennzahlen() {
  const navigate = useNavigate();
  const [loaded, setLoaded] = useState(false);
  const [access, setAccess] = useState<AccountAccess | null>(null);
  const [companySetup, setCompanySetup] = useState<CompanySetupState | null>(null);
  const [companySetupError, setCompanySetupError] = useState("");
  const [signingOut, setSigningOut] = useState(false);
  const [company, setCompany] = useState<Company | null>(null);
  const [branchesOk, setBranchesOk] = useState(false);
  const [config, setConfig] = useState<MetricConfig | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    const c = loadCompany(); setCompany(c);
    const b = loadBranches();
    setBranchesOk(!!c && !!b && b.branches.length > 0 && Object.keys(validateBranches(b, c.industry)).length === 0);
    if (c) setConfig(loadMetrics() ?? defaultMetrics(c.industry));
    checkAccountAccess()
      .then(setAccess)
      .catch(() => setAccess({ kind: "anonymous" }))
      .finally(() => setLoaded(true));
  }, []);

  useEffect(() => {
    if (access?.kind !== "company_member" || access.role !== "leitung") return;
    setCompanySetupError("");
    loadCompanySetup(access.companyId, access.companyName)
      .then(setCompanySetup)
      .catch((err) => setCompanySetupError(err instanceof Error ? err.message : "Die Einrichtung konnte nicht geladen werden."));
  }, [access]);

  useEffect(() => { if (config) saveMetrics(config); }, [config]);

  const handleSignOut = async () => {
    setSigningOut(true);
    await supabase.auth.signOut();
    setSigningOut(false);
    navigate({ to: "/anmelden", replace: true });
  };

  if (!loaded || !access) return <AppShell><p className="loading-note">Einrichtung wird geladen …</p></AppShell>;

  if (access.kind === "pending" || access.kind === "rejected" || access.kind === "no_access") {
    return (
      <AppShell setup>
        <div className="auth-stage auth-stage-centered">
          <AccessStatusCard access={access} onSignOut={handleSignOut} signingOut={signingOut} />
        </div>
      </AppShell>
    );
  }

  if (access.kind === "company_member" && access.role === "filialleiter") {
    return (
      <AppShell>
        <CompanyBranchesView access={access} onSignOut={handleSignOut} />
      </AppShell>
    );
  }

  if (access.kind === "company_member" && access.role === "leitung") {
    if (companySetupError) {
      return <AppShell><p className="field-error" role="alert">{companySetupError}</p></AppShell>;
    }
    if (!companySetup) {
      return <AppShell><p className="loading-note">Einrichtung wird geladen …</p></AppShell>;
    }
    const startStep: 1 | 2 | 3 = companySetup.branches.some((b) => b.persisted) ? 3 : companySetup.industry ? 2 : 1;
    return (
      <CompanySetupWizard
        state={companySetup}
        initialStep={startStep}
        onStateChange={setCompanySetup}
        onCompleted={() => navigate({ to: companySetup.setupCompleted ? "/einstellungen" : "/dashboard" })}
        onCancelEdit={companySetup.setupCompleted ? () => navigate({ to: "/einstellungen" }) : undefined}
        onSignOut={handleSignOut}
        signingOut={signingOut}
      />
    );
  }

  if (!company || !config || !branchesOk) return <AppShell><SetupProgress current={3}/><section className="coming-soon"><Info/><h2>Bitte zuerst Ihre Standorte erfassen</h2><p>Kennzahlen legen Sie fest, sobald Schritt {company ? 2 : 1} vollständig ist.</p><Button variant="branch" asChild><Link to={company ? "/filialen" : "/einrichtung"}><ArrowLeft/>Zu Schritt {company ? 2 : 1}</Link></Button></section></AppShell>;

  const toggleGroup = (g: MetricGroup) => { setConfig(c => c && ({ ...c, groups: { ...c.groups, [g]: !c.groups[g] } })); setError(null); };
  const setItems = (fn: (items: MetricItem[]) => MetricItem[]) => setConfig(c => c && ({ ...c, items: fn(c.items) }));
  const finish = () => { const e = validateMetrics(config); setError(e); if (e) return; saveMetrics(config); markComplete(); navigate({ to: "/dashboard" }); };
  const industryChanged = config.industry !== company.industry;

  return <AppShell><SetupProgress current={3}/><header className="page-heading setup-heading"><h1>Kennzahlen festlegen</h1><p>Welche Artikel sollen Ihre Standorte erfassen – und in welcher Bestell- bzw. Verpackungseinheit?</p></header>
    {industryChanged && <p className="setup-hint"><Info size={16}/>Ihre Branche wurde geändert. <Button variant="link" className="inline-link" onClick={() => setConfig(c => c && ({ ...defaultMetrics(company.industry), items: [...defaultMetrics(company.industry).items, ...c.items.filter(i => i.custom)] }))}>Vorschläge für {company.industry} übernehmen</Button></p>}
    <div className="metric-groups">{(Object.keys(groupLabels) as MetricGroup[]).map(g => { const Icon = icons[g]; const on = config.groups[g]; const list = config.items.filter(i => i.group === g); return <section key={g} className={`setup-card metric-group ${on ? "on" : ""}`}>
      <div className="setup-card-head"><span className="branch-pin"><Icon/></span><div><h2>{groupLabels[g].title}</h2><p>{groupLabels[g].text}</p></div><button type="button" role="switch" aria-checked={on} aria-label={`${groupLabels[g].title} erfassen`} className="switch" onClick={() => toggleGroup(g)}><span/></button></div>
      {on && (g === "betriebsmittel" || g === "zusatz") && <div className="metric-items">{list.length === 0 && <p className="muted">Noch keine Artikel – fügen Sie unten einen hinzu.</p>}{list.map(i => <div key={i.id} className="metric-item"><input type="checkbox" aria-label={`${i.name} erfassen`} checked={i.active} onChange={() => setItems(items => items.map(x => x.id === i.id ? { ...x, active: !x.active } : x))}/><span>{i.name}</span><select className="metric-unit-select" aria-label={`Erfassungseinheit für ${i.name}`} disabled={!i.active} value={units.includes(i.unit) ? i.unit : "__custom"} onChange={e => setItems(items => items.map(x => x.id === i.id ? { ...x, unit: e.target.value === "__custom" ? "" : e.target.value } : x))}>{units.map(u => <option value={u} key={u}>{u}</option>)}<option value="__custom">Andere Einheit …</option></select>{!units.includes(i.unit) && <input className="metric-custom-unit" aria-label={`Eigene Einheit für ${i.name}`} placeholder="Einheit eingeben" maxLength={35} disabled={!i.active} value={i.unit} onChange={e => setItems(items => items.map(x => x.id === i.id ? { ...x, unit: e.target.value } : x))}/>} {i.custom && <Button type="button" variant="ghost" size="icon" aria-label={`${i.name} entfernen`} onClick={() => setItems(items => items.filter(x => x.id !== i.id))}><Trash2/></Button>}</div>)}<AddItem onAdd={(name, unit) => setItems(items => [...items, customItem(g, name, unit)])}/></div>}
    </section>; })}</div>
    <p className="setup-hint"><Info size={16}/>Sie legen für jeden Artikel die Einheit fest, zum Beispiel Rollen, Flaschen oder Kartons. Der Standort meldet ganze Gebinde. Bereits gespeicherte Mengen behalten ihre damalige Einheit; bei einem Einheitenwechsel wird nicht automatisch umgerechnet.</p>
    {error && <p className="field-error" role="alert">{error}</p>}
    <div className="setup-actions"><Button variant="outline" asChild><Link to="/filialen"><ArrowLeft/>Zurück</Link></Button><Button variant="gold" className="setup-submit" onClick={finish}>Einrichtung abschließen<Check/></Button></div>
    <p className="form-footnote">Die monatliche Meldung folgt in einer späteren Phase. Alles bleibt nur in diesem Browser.</p></AppShell>;
}

function AddItem({ onAdd }: { onAdd: (name: string, unit: string) => void }) {
  const [name, setName] = useState(""); const [unit, setUnit] = useState("Stück"); const [ownUnit, setOwnUnit] = useState(""); const [err, setErr] = useState(false);
  const selectedUnit = unit === "__custom" ? ownUnit.trim() : unit;
  return <div className="add-item"><input aria-label="Neuer Artikel" placeholder="Eigener Artikel, z. B. Müllbeutel" maxLength={50} value={name} aria-invalid={err} onChange={e => { setName(e.target.value); setErr(false); }}/><select aria-label="Einheit" value={unit} onChange={e => setUnit(e.target.value)}>{units.map(u => <option key={u}>{u}</option>)}<option value="__custom">Andere …</option></select>{unit === "__custom" && <input aria-label="Eigene Einheit" placeholder="Einheit" maxLength={35} value={ownUnit} onChange={e => { setOwnUnit(e.target.value); setErr(false); }}/>}<Button type="button" variant="outline" size="sm" onClick={() => { if (name.trim().length < 2 || !selectedUnit || selectedUnit.length > 35) { setErr(true); return; } onAdd(name, selectedUnit); setName(""); setUnit("Stück"); setOwnUnit(""); setErr(false); }}><Plus/>Hinzufügen</Button>{err && <p className="field-error">Bitte Artikel und Einheit angeben.</p>}</div>;
}
