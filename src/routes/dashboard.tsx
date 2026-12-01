import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import {
  Building2, ChevronDown, Bell, UserRound, MapPin, FileCheck2, Hourglass,
  TriangleAlert, Megaphone, Info, ArrowRight, Check, CircleCheck, ArrowLeft,
  CalendarDays, Pencil, Store, LogOut,
} from "lucide-react";
import { AppShell, DemoNote } from "@/components/app-shell";
import { AccessStatusCard, CompanyBranchesView } from "@/components/cloud-workspace";
import { CompanySetupWizard } from "@/components/company-setup-wizard";
import { Button } from "@/components/ui/button";
import { supabase } from "@/integrations/supabase/client";
import { checkAccountAccess, type AccountAccess } from "@/lib/account-auth";
import { loadCompanySetup, type CompanySetupState } from "@/lib/company-setup";
import { demoBranches, getSummary } from "@/lib/demo";
import { denominatorsFor, getSetupSummary, loadSetup, type SetupState } from "@/lib/setup";
import studioImage from "@/assets/fitness-studio.jpg";

const demoSearch = { demo: 1 } as const;

export const Route = createFileRoute("/dashboard")({
  validateSearch: (search: Record<string, unknown>): { demo?: 1 } =>
    search["demo"] === 1 || search["demo"] === "1" ? { demo: 1 } : {},
  head: () => ({ meta: [
    { title: "TheNumbersCheck – Startseite" },
    { name: "description", content: "Übersicht über Ihre eigenen Standorte und Meldungen." },
    { property: "og:title", content: "TheNumbersCheck – Startseite" },
    { property: "og:type", content: "website" },
  ] }),
  component: Dashboard,
});

type DisplayBranch = {
  id: string;
  name: string;
  city: string;
  area: number;
  numbers: Array<{ label: string; value: string }>;
  complete: boolean;
  flagged: boolean;
  demo: boolean;
};

function Dashboard() {
  const navigate = useNavigate();
  const { demo } = Route.useSearch();
  const isDemo = demo === 1;
  const [access, setAccess] = useState<AccountAccess | null>(null);
  const [companySetup, setCompanySetup] = useState<CompanySetupState | null>(null);
  const [companySetupLoading, setCompanySetupLoading] = useState(false);
  const [companySetupError, setCompanySetupError] = useState("");
  const [editingStep, setEditingStep] = useState<1 | 2 | 3 | null>(null);
  const [signingOut, setSigningOut] = useState(false);
  const [setup, setSetup] = useState<SetupState | null>(null);
  const [expanded, setExpanded] = useState<string | null>(null);
  const [menu, setMenu] = useState(false);
  const [notice, setNotice] = useState(false);
  const [profile, setProfile] = useState(false);

  useEffect(() => {
    setSetup(loadSetup());
    checkAccountAccess().then(setAccess).catch(() => setAccess({ kind: "anonymous" }));
  }, []);

  const reloadCompanySetup = (companyId: string, companyName: string) => {
    setCompanySetupLoading(true);
    setCompanySetupError("");
    loadCompanySetup(companyId, companyName)
      .then((loaded) => {
        setCompanySetup(loaded);
        setEditingStep(null);
      })
      .catch((err) => {
        setCompanySetupError(
          err instanceof Error ? err.message : "Die Unternehmensdaten konnten nicht geladen werden.",
        );
      })
      .finally(() => setCompanySetupLoading(false));
  };

  useEffect(() => {
    if (access?.kind === "company_member" && access.role === "leitung") {
      reloadCompanySetup(access.companyId, access.companyName);
    } else {
      setCompanySetup(null);
      setCompanySetupError("");
      setCompanySetupLoading(false);
      setEditingStep(null);
    }
  }, [access]);

  const handleSignOut = async () => {
    setSigningOut(true);
    await supabase.auth.signOut();
    setSigningOut(false);
    navigate({ to: "/anmelden", replace: true });
  };

  if (!access) return <AppShell><p className="loading-note">Ihre Startseite wird geladen …</p></AppShell>;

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
    if (companySetupLoading || (!companySetup && !companySetupError)) {
      return <AppShell><p className="loading-note">Ihre Startseite wird geladen …</p></AppShell>;
    }

    if (companySetupError || !companySetup) {
      return (
        <AppShell>
          <section className="setup-card dashboard-empty" role="alert">
            <Info size={30} />
            <h2>Startseite konnte nicht geladen werden</h2>
            <p>{companySetupError || "Die Unternehmensdaten stehen aktuell nicht zur Verfügung."}</p>
            <div className="setup-top-actions">
              <Button type="button" variant="gold" onClick={() => reloadCompanySetup(access.companyId, access.companyName)}>
                Erneut versuchen
              </Button>
              <Button type="button" variant="outline" disabled={signingOut} onClick={handleSignOut}>
                <LogOut size={16} aria-hidden="true" />
                {signingOut ? "Wird abgemeldet …" : "Abmelden"}
              </Button>
            </div>
          </section>
        </AppShell>
      );
    }

    if (!companySetup.setupCompleted || editingStep !== null) {
      return (
        <CompanySetupWizard
          state={companySetup}
          initialStep={editingStep ?? companySetup.currentStep}
          onStateChange={setCompanySetup}
          onCompleted={(next) => {
            setCompanySetup(next);
            setEditingStep(null);
          }}
          onCancelEdit={companySetup.setupCompleted ? () => setEditingStep(null) : undefined}
          onSignOut={handleSignOut}
          signingOut={signingOut}
        />
      );
    }

    const persistedBranches = companySetup.branches.filter((b) => b.persisted);
    const cloudDenominators = denominatorsFor(companySetup.industry, companySetup.otherCapacityLabel);
    const cloudStats = [
      { title: "Filialen gesamt", value: persistedBranches.length, icon: MapPin, decoration: Building2, tone: "gold" },
      { title: "Meldungen eingegangen", value: 0, icon: FileCheck2, decoration: CircleCheck, tone: "blue" },
      { title: "Fehlende Meldungen", value: persistedBranches.length, icon: Hourglass, decoration: Hourglass, tone: "gold" },
      { title: "Auffällige Filialen", value: 0, icon: TriangleAlert, decoration: TriangleAlert, tone: "red" },
    ];

    return (
      <AppShell>
        <header className="dashboard-header">
          <div className="page-heading">
            <h1>Startseite</h1>
            <p>{companySetup.companyName} · Unternehmensleitung</p>
          </div>
          <div className="header-actions">
            <Button type="button" variant="outline" onClick={() => setEditingStep(1)}>
              <Pencil size={16} aria-hidden="true" />
              Einrichtung bearbeiten
            </Button>
            <Button type="button" variant="outline" disabled={signingOut} onClick={handleSignOut}>
              <LogOut size={16} aria-hidden="true" />
              {signingOut ? "Wird abgemeldet …" : "Abmelden"}
            </Button>
          </div>
        </header>
        <div className="period-row">
          <span className="prototype-label">
            <span />
            {companySetup.industry ? `${companySetup.industry} · ${companySetup.companyName}` : companySetup.companyName}
          </span>
          <div className="period-display">
            <CalendarDays size={15} />
            Noch keine Verbrauchsmeldungen
          </div>
        </div>
        <section className="stat-grid" aria-label="Übersicht">
          {cloudStats.map((stat) => (
            <div key={stat.title} className={"stat-card tone-" + stat.tone}>
              <stat.icon className="stat-icon" />
              <div>
                <h2>{stat.title}</h2>
                <strong>{stat.value}</strong>
              </div>
              <stat.decoration className="stat-decoration" />
            </div>
          ))}
        </section>
        <section className="important-section">
          <h2><Megaphone />Heute wichtig</h2>
          <div className="important-info">
            <Info />
            <span>
              Ihre Standorte sind zentral gespeichert. Sobald Monatsmeldungen eingehen, erscheinen hier Ihre aktuellen Hinweise.
            </span>
          </div>
        </section>
        <section className="branch-section">
          <div className="section-heading">
            <h2>Filialstatus</h2>
            <span>{persistedBranches.length} {persistedBranches.length === 1 ? "Filiale" : "Filialen"}</span>
          </div>
          {persistedBranches.length === 0 ? (
            <div className="setup-card cloud-empty">
              <Store size={26} aria-hidden="true" />
              <p>Es sind noch keine Filialen angelegt.</p>
              <Button type="button" variant="gold" onClick={() => setEditingStep(2)}>
                Filialen erfassen <ArrowRight />
              </Button>
            </div>
          ) : (
            <div className="branch-list">
              {persistedBranches.map((branch) => {
                const areaNum = Number(branch.area.replace(",", "."));
                const numbers = cloudDenominators
                  .filter((d) => !d.optional || !!branch.counts[d.key])
                  .map((d) => ({ label: d.label, value: branch.counts[d.key] || "–" }));
                return (
                  <article key={branch.id} className="branch-card">
                    <div className="branch-main">
                      <div className="branch-identity">
                        <span className="branch-placeholder" aria-hidden="true"><Store size={29} /></span>
                        <div>
                          <h3>{branch.name}</h3>
                          <p><MapPin />{branch.city || "Ort nicht hinterlegt"}</p>
                        </div>
                      </div>
                      <div className="branch-report">
                        <FileCheck2 />
                        <div>
                          <span className="status-label">Monatsmeldung</span>
                          <span className="status-pill pending">Offen</span>
                        </div>
                      </div>
                      <div className="branch-review">
                        <span className="status-label">Verbrauchsprüfung</span>
                        <span className="status-pill unknown">
                          <Hourglass />
                          Noch nicht möglich
                        </span>
                      </div>
                      <Button
                        variant="branch"
                        aria-expanded={expanded === branch.id}
                        onClick={() => setExpanded(expanded === branch.id ? null : branch.id)}
                      >
                        {expanded === branch.id ? "Schließen" : "Zur Filiale"}
                        {expanded === branch.id ? <ChevronDown /> : <ArrowRight />}
                      </Button>
                    </div>
                    {expanded === branch.id && (
                      <div className="branch-details">
                        <div>
                          <span>Fläche</span>
                          <strong>{Number.isFinite(areaNum) && areaNum > 0 ? `${areaNum.toLocaleString("de-DE")} m²` : "–"}</strong>
                        </div>
                        {numbers.map((v) => (
                          <div key={v.label}><span>{v.label}</span><strong>{v.value}</strong></div>
                        ))}
                        <p>Noch keine Verbrauchsdaten gemeldet. Eine Verbrauchsprüfung ist daher nicht möglich.</p>
                        <Button type="button" variant="link" onClick={() => setEditingStep(2)}>
                          <Pencil />Filialdaten bearbeiten
                        </Button>
                      </div>
                    )}
                  </article>
                );
              })}
            </div>
          )}
        </section>
        <footer className="dashboard-footer">
          <div className="setup-top-actions">
            <Button type="button" variant="link" onClick={() => setEditingStep(2)}><Pencil />Filialen bearbeiten</Button>
            <Button type="button" variant="link" onClick={() => setEditingStep(3)}><Pencil />Kennzahlen bearbeiten</Button>
          </div>
          <div className="demo-note"><Info size={15} />Zentral für {companySetup.companyName} gespeichert</div>
        </footer>
      </AppShell>
    );
  }

  if (!isDemo && !setup) return <AppShell><p className="loading-note">Ihre Startseite wird geladen …</p></AppShell>;

  if (!isDemo && setup && setup.status !== "complete") {
    const next = setup.status === "none" ? "/einrichtung" : setup.next;
    return <AppShell>
      <header className="page-heading"><h1>Ihre Startseite</h1><p>Schließen Sie die Einrichtung ab.</p></header>
      <section className="setup-card dashboard-empty">
        <Info size={30}/>
        <h2>{setup.status === "none" ? "Noch kein Unternehmen eingerichtet" : "Ihre Einrichtung ist noch nicht abgeschlossen"}</h2>
        <p>Erst danach zeigen wir Ihre eigenen Filialen an. Die Fitnessstudios sind ausschließlich im separaten Demomodus sichtbar.</p>
        <Button variant="gold" asChild><Link to={next}>Einrichtung fortsetzen <ArrowRight/></Link></Button>
        <Button variant="link" asChild><Link to="/dashboard" search={demoSearch}>Mit Beispieldaten ansehen</Link></Button>
      </section>
    </AppShell>;
  }

  const real = !isDemo && setup?.status === "complete" ? setup : null;
  const branches: DisplayBranch[] = isDemo
    ? demoBranches.map(b => ({
      id: b.id, name: b.name, city: b.city, area: b.area,
      numbers: [{ label: "Mitglieder", value: String(b.members) }],
      complete: b.complete, flagged: b.flagged, demo: true,
    }))
    : real ? real.branches.branches.map(b => ({
      id: b.id, name: b.name, city: b.city, area: Number(b.area.replace(",", ".")),
      numbers: denominatorsFor(real.company.industry, real.branches.otherLabel)
        .filter(d => !d.optional || !!b.counts[d.key])
        .map(d => ({ label: d.label, value: b.counts[d.key] || "0" })),
      complete: false, flagged: false, demo: false,
    })) : [];

  const summary = isDemo ? getSummary(demoBranches) : real ? getSetupSummary(real.branches) : { total: 0, complete: 0, missing: 0, flagged: 0 };
  const companyName = isDemo ? "FitLife Studios GmbH – Demo" : real?.company.name || "Ihr Unternehmen";
  const stats = [
    { title: "Filialen gesamt", value: summary.total, icon: MapPin, decoration: Building2, tone: "gold" },
    { title: "Meldungen eingegangen", value: summary.complete, icon: FileCheck2, decoration: CircleCheck, tone: "blue" },
    { title: "Fehlende Meldungen", value: summary.missing, icon: Hourglass, decoration: Hourglass, tone: "gold" },
    { title: "Auffällige Filialen", value: summary.flagged, icon: TriangleAlert, decoration: TriangleAlert, tone: "red" },
  ];

  return <AppShell>
    <header className="dashboard-header">
      <div className="page-heading"><h1>Startseite</h1><p>Ihr schneller Überblick über alle Filialen</p></div>
      <div className="header-actions">
        <div className="company-menu">
          <Button variant="outline" className="company-button" onClick={() => setMenu(!menu)} aria-expanded={menu}><Building2/><span>{companyName}</span><ChevronDown/></Button>
          {menu && <div className="header-popover"><strong>{companyName}</strong><p>{isDemo ? "Fiktives Beispielunternehmen" : "Unternehmen und Standorte lokal gespeichert"}</p><Button variant="link" asChild><Link to="/einrichtung"><Pencil/>Unternehmen bearbeiten</Link></Button></div>}
        </div>
        <div className="action-container">
          <Button variant="ghost" size="icon" className="notification-button" aria-label="Benachrichtigungen" onClick={() => setNotice(!notice)}><Bell/>{isDemo && <span/>}</Button>
          {notice && <div className="header-popover"><strong>Heute wichtig</strong><p>{isDemo ? "Eine Monatsmeldung fehlt; eine Verbrauchsauffälligkeit ist zu prüfen." : "Die Verbrauchsmeldung wird in einer späteren Phase freigeschaltet."}</p></div>}
        </div>
        <div className="action-container">
          <Button variant="ghost" size="icon" className="user-button" aria-label="Konto" onClick={() => setProfile(!profile)}><UserRound/></Button>
          {profile && <div className="header-popover"><strong>{isDemo ? "Demonstration" : "Lokaler Prototyp"}</strong><p>Es ist noch kein Benutzerkonto angemeldet.</p><Button variant="link" asChild><Link to="/einrichtung">Zur Einrichtung</Link></Button></div>}
        </div>
      </div>
    </header>
    <div className="period-row">
      <span className="prototype-label"><span/>{isDemo ? "Beispieldaten · 3 Fitnessstudios" : real?.company.industry + " · Ihr Unternehmen"}</span>
      <div className="period-display"><CalendarDays size={15}/>{isDemo ? "Meldezeitraum: Oktober 2026" : "Noch keine Verbrauchsmeldungen"}</div>
    </div>
    <section className="stat-grid" aria-label="Übersicht">
      {stats.map(stat => <div key={stat.title} className={"stat-card tone-" + stat.tone}>
        <stat.icon className="stat-icon"/><div><h2>{stat.title}</h2><strong>{stat.value}</strong></div><stat.decoration className="stat-decoration"/>
      </div>)}
    </section>
    <section className="important-section">
      <h2><Megaphone/>Heute wichtig</h2>
      {isDemo ? <>
        <div className="important-alert"><TriangleAlert/><span>1 Filiale hat noch keine Monatsmeldung gesendet.</span><Button variant="ghost" size="icon" aria-label="Fehlende Monatsmeldung ansehen" onClick={() => setExpanded("halberstadt")}><ArrowRight/></Button></div>
        <div className="important-info"><Info/><span>Studio Thale zeigt eine Auffälligkeit beim Wasserverbrauch.</span><Button variant="ghost" size="icon" aria-label="Auffälligkeit in Thale ansehen" onClick={() => setExpanded("thale")}><ArrowRight/></Button></div>
      </> : <div className="important-info"><Info/><span>Ihre Standorte sind angelegt. Die Monatsmeldungen und Verbrauchsauswertungen werden als Nächstes ergänzt – bislang liegen keine Verbrauchsdaten vor.</span></div>}
    </section>
    <section className="branch-section">
      <div className="section-heading"><h2>Filialstatus</h2><span>{branches.length} {branches.length === 1 ? "Filiale" : "Filialen"}</span></div>
      <div className="branch-list">{branches.map(branch => <article key={branch.id} className={"branch-card" + (branch.flagged ? " flagged" : "")}>
        <div className="branch-main">
          <div className="branch-identity">
            {branch.demo ? <img src={studioImage} alt="Fitnessstudio – Beispielbild" width={1024} height={640} loading="lazy"/> :
              <span className="branch-placeholder" aria-hidden="true"><Store size={29}/></span>}
            <div><h3>{branch.name}</h3><p><MapPin/>{branch.city}</p></div>
          </div>
          <div className="branch-report"><FileCheck2/><div><span className="status-label">Monatsmeldung</span><span className={"status-pill " + (branch.complete ? "success" : "pending")}>{branch.complete ? "Fertig" : "Offen"}</span></div></div>
          <div className="branch-review"><span className="status-label">Verbrauchsprüfung</span><span className={"status-pill " + (!branch.complete ? "unknown" : branch.flagged ? "danger" : "success")}>
            {!branch.complete ? <Hourglass/> : branch.flagged ? <TriangleAlert/> : <CircleCheck/>}
            {!branch.complete ? "Noch nicht möglich" : branch.flagged ? "Auffällig" : "Unauffällig"}
          </span></div>
          <Button variant="branch" aria-expanded={expanded === branch.id} onClick={() => setExpanded(expanded === branch.id ? null : branch.id)}>
            {expanded === branch.id ? "Schließen" : "Zur Filiale"}{expanded === branch.id ? <ChevronDown/> : <ArrowRight/>}
          </Button>
        </div>
        {expanded === branch.id && <div className="branch-details">
          <div><span>Fläche</span><strong>{branch.area.toLocaleString("de-DE")} m²</strong></div>
          {branch.numbers.map(v => <div key={v.label}><span>{v.label}</span><strong>{v.value}</strong></div>)}
          <p>{branch.demo ? branch.complete ? branch.flagged ? "Wasserverbrauch: Abweichung festgestellt. Bitte prüfen." : "Fiktive Monatsmeldung vollständig." : "Die fiktive Monatsmeldung steht noch aus." : "Noch keine Verbrauchsdaten gemeldet. Eine Verbrauchsprüfung ist daher nicht möglich."}</p>
          {branch.demo ? <span className="detail-note"><Check size={14}/>Fiktiver Beispielstandort</span> :
            <Button variant="link" asChild><Link to="/filialen"><Pencil/>Filialdaten bearbeiten</Link></Button>}
        </div>}
      </article>)}</div>
    </section>
    <footer className="dashboard-footer">
      {isDemo ? <Button variant="link" asChild><Link to="/einrichtung"><ArrowLeft/>Demo verlassen</Link></Button> :
        <Button variant="link" asChild><Link to="/filialen"><Pencil/>Filialen bearbeiten</Link></Button>}
      {isDemo ? <DemoNote/> : <div className="demo-note"><Info size={15}/>Einrichtungsdaten nur in diesem Browser · noch keine gemeinsame Datenbank</div>}
    </footer>
  </AppShell>;
}
