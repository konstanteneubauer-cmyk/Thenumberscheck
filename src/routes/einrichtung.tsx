import { createFileRoute, Link, Navigate, useNavigate } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import {
  Building2,
  Layers,
  MapPin,
  Users,
  ArrowRight,
  Store,
  ChartNoAxesColumnIncreasing,
  Check,
  UserRound,
  ChevronRight,
  Info,
} from "lucide-react";
import { AppShell, SetupProgress } from "@/components/app-shell";
import { BrandMonogram } from "@/components/brand-logo";
import { AccessStatusCard, CompanyBranchesView } from "@/components/cloud-workspace";
import { CompanySetupWizard } from "@/components/company-setup-wizard";
import { Button } from "@/components/ui/button";
import { supabase } from "@/integrations/supabase/client";
import { SetupLoadFailure } from "@/components/setup-access";
import { useSetupAccess } from "@/hooks/use-setup-access";
import { companySchema, industries, draftKey } from "@/lib/demo";
import { loadSetup } from "@/lib/setup";

const demoSearch = { demo: 1 } as const;

export const Route = createFileRoute("/einrichtung")({
  head: () => ({
    meta: [
      { title: "TheNumbersCheck – Unternehmen einrichten" },
      {
        name: "description",
        content: "Richten Sie Ihr Unternehmen im TheNumbersCheck-Prototyp ein.",
      },
      { property: "og:title", content: "TheNumbersCheck – Unternehmen einrichten" },
      { property: "og:description", content: "Der einfache Einstieg in Ihren Standortüberblick." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
  }),
  component: EinrichtungPage,
});

function EinrichtungPage() {
  const navigate = useNavigate();
  const { access, companySetup, setCompanySetup, failed, retry } = useSetupAccess();
  const [signingOut, setSigningOut] = useState(false);
  const [form, setForm] = useState({ name: "", industry: "", branches: "", regional: false });
  const [ready, setReady] = useState(false);
  const [errors, setErrors] = useState<Partial<Record<"name" | "industry" | "branches", string>>>(
    {},
  );
  const [account, setAccount] = useState(false);
  const [saved, setSaved] = useState(false);
  const [complete, setComplete] = useState(false);
  useEffect(() => {
    if (access?.kind !== "anonymous") return;
    try {
      const raw = localStorage.getItem(draftKey);
      if (raw) {
        const result = companySchema.safeParse(JSON.parse(raw));
        if (result.success) {
          setForm({ ...result.data, branches: String(result.data.branches) });
          setSaved(true);
        } else {
          const partial = JSON.parse(raw);
          if (
            typeof partial.name === "string" &&
            typeof partial.industry === "string" &&
            typeof partial.branches === "string" &&
            typeof partial.regional === "boolean"
          ) {
            setForm(partial);
            setSaved(true);
          }
        }
      }
    } catch {
      /* An unavailable local draft does not block setup. */
    }
    setComplete(loadSetup().status === "complete");
    setReady(true);
  }, [access]);

  useEffect(() => {
    if (ready) {
      try {
        localStorage.setItem(draftKey, JSON.stringify(form));
      } catch {
        /* The prototype remains usable without storage. */
      }
    }
  }, [form, ready]);

  const handleSignOut = async () => {
    setSigningOut(true);
    await supabase.auth.signOut();
    setSigningOut(false);
    navigate({ to: "/anmelden", replace: true });
  };

  if (failed) return <SetupLoadFailure retry={retry} />;
  if (!access || (access.kind === "anonymous" && !ready)) {
    return (
      <AppShell>
        <p className="loading-note">Einrichtung wird geladen …</p>
      </AppShell>
    );
  }
  if (access.kind === "admin") return <Navigate to="/administrator" replace />;

  if (access?.kind === "pending" || access?.kind === "rejected" || access?.kind === "no_access") {
    return (
      <AppShell setup>
        <div className="auth-stage auth-stage-centered">
          <AccessStatusCard access={access} onSignOut={handleSignOut} signingOut={signingOut} />
        </div>
      </AppShell>
    );
  }

  if (access?.kind === "company_member" && access.role === "filialleiter") {
    return (
      <AppShell>
        <CompanyBranchesView access={access} onSignOut={handleSignOut} />
      </AppShell>
    );
  }

  if (access?.kind === "company_member" && access.role === "leitung") {
    if (!companySetup) {
      return (
        <AppShell>
          <p className="loading-note">Einrichtung wird geladen …</p>
        </AppShell>
      );
    }
    return (
      <CompanySetupWizard
        state={companySetup}
        initialStep={1}
        onStateChange={setCompanySetup}
        onCompleted={() => navigate({ to: "/dashboard" })}
        onSignOut={handleSignOut}
        signingOut={signingOut}
      />
    );
  }

  const change = (key: "name" | "industry" | "branches", value: string) => {
    setForm((previous) => ({ ...previous, [key]: value }));
    setErrors((previous) => ({ ...previous, [key]: "" }));
  };
  const submit = (event: React.FormEvent) => {
    event.preventDefault();
    const result = companySchema.safeParse(form);
    if (!result.success) {
      setErrors(
        Object.fromEntries(
          result.error.issues.map((issue) => [String(issue.path[0]), issue.message]),
        ),
      );
      return;
    }
    try {
      localStorage.setItem(draftKey, JSON.stringify(form));
    } catch {
      /* Continue without storage. */
    }
    navigate({ to: "/filialen" });
  };
  const steps = [
    { icon: Building2, title: "Unternehmen anlegen", text: "Grunddaten erfassen." },
    {
      icon: Store,
      title: "Standorte erfassen",
      text: "Standorte und Vergleichsgrößen hinterlegen.",
    },
    {
      icon: ChartNoAxesColumnIncreasing,
      title: "Kennzahlen festlegen",
      text: "Verbrauchswerte bestimmen.",
    },
  ];
  return (
    <AppShell setup>
      <div className="setup-top">
        <span className="prototype-label">
          <span />
          Prototyp · Phase 1
        </span>
        <Button
          variant="ghost"
          size="icon"
          className="user-button"
          aria-label="Kontoinformation"
          onClick={() => setAccount(!account)}
        >
          <UserRound />
        </Button>
      </div>
      <SetupProgress current={1} />
      <header className="welcome-heading">
        <BrandMonogram />
        <h1>Willkommen bei TheNumbersCheck</h1>
        <p>
          <span />
          Richten Sie Ihr Unternehmen in wenigen Schritten ein.
          <span />
        </p>
      </header>
      <form className="setup-form" onSubmit={submit} noValidate>
        <div className="form-fields">
          <div className="form-row">
            <Building2 className="field-icon" />
            <label htmlFor="company">
              Unternehmensname <span className="required">*</span>
            </label>
            <div className="field-control">
              <input
                id="company"
                placeholder="z. B. FitLife Studios GmbH"
                maxLength={100}
                value={form.name}
                onChange={(e) => change("name", e.target.value)}
                aria-invalid={!!errors.name}
                aria-describedby={errors.name ? "error-name" : undefined}
              />
              {errors.name && (
                <p id="error-name" className="field-error">
                  {errors.name}
                </p>
              )}
            </div>
          </div>
          <div className="form-row">
            <Layers className="field-icon" />
            <label htmlFor="industry">
              Branche /<br />
              Unternehmensart <span className="required">*</span>
            </label>
            <div className="field-control">
              <select
                id="industry"
                value={form.industry}
                onChange={(e) => change("industry", e.target.value)}
                aria-invalid={!!errors.industry}
              >
                <option value="">Bitte auswählen</option>
                {industries.map((industry) => (
                  <option key={industry}>{industry}</option>
                ))}
              </select>
              {errors.industry && <p className="field-error">{errors.industry}</p>}
            </div>
          </div>
          <div className="form-row">
            <MapPin className="field-icon" />
            <label htmlFor="branches">
              Anzahl Ihrer Standorte <span className="required">*</span>
            </label>
            <div className="field-control">
              <input
                id="branches"
                type="number"
                min="1"
                step="1"
                placeholder="z. B. 3"
                value={form.branches}
                onChange={(e) => change("branches", e.target.value)}
                aria-invalid={!!errors.branches}
              />
              {errors.branches && <p className="field-error">{errors.branches}</p>}
            </div>
          </div>
          <div className="form-row">
            <Users className="field-icon" />
            <span className="field-label" id="regional-label">
              Möchten Sie
              <br />
              Regionalleitungen einsetzen?
            </span>
            <div className="segmented" role="group" aria-labelledby="regional-label">
              <Button
                type="button"
                variant="ghost"
                aria-pressed={form.regional}
                className={form.regional ? "selected" : ""}
                onClick={() => setForm((p) => ({ ...p, regional: true }))}
              >
                {form.regional ? <Check /> : <span className="radio-dot" />}Ja
              </Button>
              <Button
                type="button"
                variant="ghost"
                aria-pressed={!form.regional}
                className={!form.regional ? "selected" : ""}
                onClick={() => setForm((p) => ({ ...p, regional: false }))}
              >
                {!form.regional ? <Check /> : <span className="radio-dot" />}Nein
              </Button>
            </div>
          </div>
        </div>
        <Button variant="gold" className="setup-submit" type="submit">
          {complete || saved ? "Speichern und weiter" : "Einrichtung starten"}
          <ArrowRight />
        </Button>
        <div className="form-footnote">
          {complete
            ? "Ihre Einrichtung ist gespeichert. Erfasste Standorte und Kennzahlen bleiben beim Bearbeiten erhalten."
            : saved
              ? "Ihr lokaler Entwurf wurde wiederhergestellt."
              : "* Pflichtfelder · Entwurf bleibt nur in diesem Browser."}
          {complete && (
            <>
              {" "}
              <Link to="/dashboard">Zur Startseite</Link>
            </>
          )}
        </div>
      </form>
      <div className="process-steps">
        {steps.map((step, index) => (
          <div className="process-item" key={step.title}>
            <div className="process-card">
              <div className="step-icon">
                <step.icon />
              </div>
              <h2>
                <span>{index + 1}</span>
                {step.title}
              </h2>
              <p>{step.text}</p>
            </div>
            {index < 2 && <ChevronRight className="step-arrow" />}
          </div>
        ))}
      </div>
      <div className="setup-bottom">
        <Button variant="link" onClick={() => setAccount(!account)}>
          Ich habe bereits ein Konto
        </Button>
        {account && (
          <p role="status" className="account-info">
            <Info size={16} />
            Anmelden ist in diesem Prototyp noch nicht verfügbar.
          </p>
        )}
        <Link to="/dashboard" search={demoSearch} className="demo-link">
          Mit Beispieldaten ansehen <ArrowRight size={15} />
        </Link>
      </div>
    </AppShell>
  );
}
