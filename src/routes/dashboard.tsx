import type { CompanyScope } from "@/components/admin-company-view";
import type { CompanySetupState } from "@/lib/company-setup";
import { CompanySignature } from "@/components/company-signature";
import { SignOutButton } from "@/components/sign-out-button";
import { createFileRoute, Link, Navigate, useNavigate } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import {
  Building2,
  ChevronDown,
  Bell,
  UserRound,
  MapPin,
  FileCheck2,
  Hourglass,
  TriangleAlert,
  Megaphone,
  Info,
  ArrowRight,
  CircleCheck,
  ArrowLeft,
  CalendarDays,
  Pencil,
} from "lucide-react";
import { AppShell, DemoNote } from "@/components/app-shell";
import { AccessStatusCard } from "@/components/cloud-workspace";
import { DashboardPriorities } from "@/components/dashboard-priorities";
import { CompanyDashboard } from "@/components/company-dashboard";
import { CompanySetupWizard } from "@/components/company-setup-wizard";
import { Button } from "@/components/ui/button";
import { supabase } from "@/integrations/supabase/client";
import { SetupLoadFailure } from "@/components/setup-access";
import { useSetupAccess } from "@/hooks/use-setup-access";
import { demoBranches, getSummary } from "@/lib/demo";
import { getSetupSummary, loadSetup, type SetupState } from "@/lib/setup";

const demoSearch = { demo: 1 } as const;

export const Route = createFileRoute("/dashboard")({
  validateSearch: (search: Record<string, unknown>): { demo?: 1 } =>
    search["demo"] === 1 || search["demo"] === "1" ? { demo: 1 } : {},
  head: () => ({
    meta: [
      { title: "TheNumbersCheck – Startseite" },
      { name: "description", content: "Übersicht über Ihre eigenen Standorte und Meldungen." },
      { property: "og:title", content: "TheNumbersCheck – Startseite" },
      {
        property: "og:description",
        content: "Übersicht über Ihre eigenen Standorte und Meldungen.",
      },
      { name: "twitter:card", content: "summary" },
      { property: "og:type", content: "website" },
    ],
  }),
  component: Dashboard,
});

function Dashboard() {
  const navigate = useNavigate();
  const { demo } = Route.useSearch();
  const isDemo = demo === 1;
  const { access, companySetup, setCompanySetup, failed, retry } = useSetupAccess();
  const [editingStep, setEditingStep] = useState<1 | 2 | 3 | null>(null);
  const [signingOut, setSigningOut] = useState(false);
  const [setup, setSetup] = useState<SetupState | null>(null);
  const [menu, setMenu] = useState(false);
  const [notice, setNotice] = useState(false);
  const [profile, setProfile] = useState(false);

  useEffect(() => {
    if (access?.kind === "anonymous") setSetup(loadSetup());
  }, [access]);

  const handleSignOut = async () => {
    setSigningOut(true);
    await supabase.auth.signOut();
    setSigningOut(false);
    navigate({ to: "/anmelden", replace: true });
  };

  if (failed) return <SetupLoadFailure retry={retry} />;
  if (access?.kind === "admin") return <Navigate to="/administrator" replace />;
  if (!access)
    return (
      <AppShell>
        <p className="loading-note">Ihre Startseite wird geladen …</p>
      </AppShell>
    );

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
    return <Navigate to="/ablesung" replace />;
  }

  if (access.kind === "company_member" && access.role === "leitung") {
    if (!companySetup) {
      return (
        <AppShell>
          <p className="loading-note">Ihre Startseite wird geladen …</p>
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
          onSignOut={handleSignOut}
          signingOut={signingOut}
        />
      );
    }

    return (
      <LeadershipDashboard
        companySetup={companySetup}
        access={access}
        onEdit={setEditingStep}
      />
    );
  }

  if (!isDemo && !setup)
    return (
      <AppShell>
        <p className="loading-note">Ihre Startseite wird geladen …</p>
      </AppShell>
    );

  if (!isDemo && setup && setup.status !== "complete") {
    const next = setup.status === "none" ? "/einrichtung" : setup.next;
    return (
      <AppShell>
        <header className="page-heading">
          <h1>Ihre Startseite</h1>
          <p>Schließen Sie die Einrichtung ab.</p>
        </header>
        <section className="setup-card dashboard-empty">
          <Info size={30} />
          <h2>
            {setup.status === "none"
              ? "Noch kein Unternehmen eingerichtet"
              : "Ihre Einrichtung ist noch nicht abgeschlossen"}
          </h2>
          <p>
            Erst danach zeigen wir Ihre eigenen Standorte an. Die Fitnessstudios sind ausschließlich
            im separaten Demomodus sichtbar.
          </p>
          <Button variant="gold" asChild>
            <Link to={next}>
              Einrichtung fortsetzen <ArrowRight />
            </Link>
          </Button>
          <Button variant="link" asChild>
            <Link to="/dashboard" search={demoSearch}>
              Mit Beispieldaten ansehen
            </Link>
          </Button>
        </section>
      </AppShell>
    );
  }

  const real = !isDemo && setup?.status === "complete" ? setup : null;
  const summary = isDemo
    ? getSummary(demoBranches)
    : real
      ? getSetupSummary(real.branches)
      : { total: 0, complete: 0, missing: 0, flagged: 0 };
  const companyName = isDemo
    ? "FitLife Studios GmbH – Demo"
    : real?.company.name || "Ihr Unternehmen";
  const stats = [
    {
      title: "Standorte gesamt",
      value: summary.total,
      icon: MapPin,
      decoration: Building2,
      tone: "gold",
    },
    {
      title: "Meldungen eingegangen",
      value: summary.complete,
      icon: FileCheck2,
      decoration: CircleCheck,
      tone: "blue",
    },
    {
      title: "Fehlende Meldungen",
      value: summary.missing,
      icon: Hourglass,
      decoration: Hourglass,
      tone: "gold",
    },
    {
      title: "Auffällige Standorte",
      value: summary.flagged,
      icon: TriangleAlert,
      decoration: TriangleAlert,
      tone: "red",
    },
  ];

  return (
    <AppShell>
      <header className="dashboard-header">
        <div className="page-heading">
          <h1>Startseite</h1>
          <p>Ihr schneller Überblick über alle Standorte</p>
        </div>
        <div className="header-actions">
          <div className="company-menu">
            <Button
              variant="outline"
              className="company-button"
              onClick={() => setMenu(!menu)}
              aria-expanded={menu}
            >
              <Building2 />
              <span>{companyName}</span>
              <ChevronDown />
            </Button>
            {menu && (
              <div className="header-popover">
                <strong>{companyName}</strong>
                <p>
                  {isDemo
                    ? "Fiktives Beispielunternehmen"
                    : "Unternehmen und Standorte lokal gespeichert"}
                </p>
                <Button variant="link" asChild>
                  <Link to="/einrichtung">
                    <Pencil />
                    Unternehmen bearbeiten
                  </Link>
                </Button>
              </div>
            )}
          </div>
          <div className="action-container">
            <Button
              variant="ghost"
              size="icon"
              className="notification-button"
              aria-label="Benachrichtigungen"
              onClick={() => setNotice(!notice)}
            >
              <Bell />
              {isDemo && <span />}
            </Button>
            {notice && (
              <div className="header-popover">
                <strong>Heute wichtig</strong>
                <p>
                  {isDemo
                    ? "Eine Monatsmeldung fehlt; eine Verbrauchsauffälligkeit ist zu prüfen."
                    : "Die Verbrauchsmeldung wird in einer späteren Phase freigeschaltet."}
                </p>
              </div>
            )}
          </div>
          <div className="action-container">
            <Button
              variant="ghost"
              size="icon"
              className="user-button"
              aria-label="Konto"
              onClick={() => setProfile(!profile)}
            >
              <UserRound />
            </Button>
            {profile && (
              <div className="header-popover">
                <strong>{isDemo ? "Demonstration" : "Lokaler Prototyp"}</strong>
                <p>Es ist noch kein Benutzerkonto angemeldet.</p>
                <Button variant="link" asChild>
                  <Link to="/einrichtung">Zur Einrichtung</Link>
                </Button>
              </div>
            )}
          </div>
        </div>
      </header>
      <div className="period-row">
        <span className="prototype-label">
          <span />
          {isDemo
            ? "Beispieldaten · 3 Fitnessstudios"
            : real?.company.industry + " · Ihr Unternehmen"}
        </span>
        <div className="period-display">
          <CalendarDays size={15} />
          {isDemo ? "Meldezeitraum: Oktober 2026" : "Noch keine Verbrauchsmeldungen"}
        </div>
      </div>
      <section className="stat-grid" aria-label="Übersicht">
        {stats.map((stat) => (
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
        <h2>
          <Megaphone />
          Heute wichtig
        </h2>
        {isDemo ? (
          <>
            {demoBranches
              .filter((branch) => !branch.complete)
              .map((branch) => (
                <div className="important-alert" key={branch.id}>
                  <TriangleAlert />
                  <span>{branch.name} hat noch keine Monatsmeldung gesendet.</span>
                </div>
              ))}
            {demoBranches
              .filter((branch) => branch.complete && branch.flagged)
              .map((branch) => (
                <div className="important-info" key={branch.id}>
                  <Info />
                  <span>{branch.name} zeigt eine Auffälligkeit beim Wasserverbrauch.</span>
                </div>
              ))}
          </>
        ) : (
          <div className="important-info">
            <Info />
            <span>
              Ihre Standorte sind angelegt. Die Monatsmeldungen und Verbrauchsauswertungen werden
              als Nächstes ergänzt – bislang liegen keine Verbrauchsdaten vor.
            </span>
          </div>
        )}
      </section>
      <footer className="dashboard-footer">
        {isDemo ? (
          <Button variant="link" asChild>
            <Link to="/einrichtung">
              <ArrowLeft />
              Demo verlassen
            </Link>
          </Button>
        ) : (
          <Button variant="link" asChild>
            <Link to="/filialen">
              <Pencil />
              Standorte bearbeiten
            </Link>
          </Button>
        )}
        {isDemo ? (
          <DemoNote />
        ) : (
          <div className="demo-note">
            <Info size={15} />
            Einrichtungsdaten nur in diesem Browser · noch keine gemeinsame Datenbank
          </div>
        )}
      </footer>
    </AppShell>
  );
}

export function LeadershipDashboard({ companySetup, access, onEdit }: {
  companySetup: CompanySetupState;
  access: CompanyScope;
  onEdit: (step: 2 | 3) => void;
}) {
  return (
    <AppShell>
      <header className="dashboard-header">
        <div className="page-heading">
          <h1>Startseite</h1>
          <CompanySignature name={companySetup.companyName} />
        </div>
        <div className="header-actions">
          <SignOutButton />
        </div>
      </header>
      <CompanyDashboard
        state={companySetup}
        onEdit={onEdit}
        priorities={
          <DashboardPriorities
            companyId={access.companyId}
            companyName={access.companyName}
            userId={access.userId}
          />
        }
        focusOnActions
      />
    </AppShell>
  );
}
