import { clearSaveNotice, showSaved } from "@/lib/save-notice";
import { createFileRoute, Link, Navigate, useNavigate } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { ArrowLeft, ArrowRight, Info, MapPin, Plus, Trash2 } from "lucide-react";
import { AppShell, SetupProgress } from "@/components/app-shell";
import { AccessStatusCard } from "@/components/cloud-workspace";
import { CompanySetupWizard } from "@/components/company-setup-wizard";
import { Button } from "@/components/ui/button";
import { supabase } from "@/integrations/supabase/client";
import { SetupLoadFailure } from "@/components/setup-access";
import { useSetupAccess } from "@/hooks/use-setup-access";
import type { Company } from "@/lib/demo";
import {
  denominatorsFor,
  emptyBranch,
  loadBranches,
  loadCompany,
  prepareBranches,
  saveBranches,
  saveCompanyCount,
  validateBranches,
  type BranchDraft,
  type BranchStore,
} from "@/lib/setup";

export const Route = createFileRoute("/filialen")({
  head: () => ({
    meta: [
      { title: "TheNumbersCheck – Standorte erfassen" },
      { name: "description", content: "Erfassen Sie Ihre Standorte und Vergleichsgrößen." },
      { property: "og:title", content: "TheNumbersCheck – Standorte" },
      { property: "og:description", content: "Ihre Standorte im TheNumbersCheck." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
  }),
  component: Filialen,
});

function Filialen() {
  const navigate = useNavigate();
  const [loaded, setLoaded] = useState(false);
  const { access, companySetup, setCompanySetup, failed, retry } = useSetupAccess();
  const [signingOut, setSigningOut] = useState(false);
  const [company, setCompany] = useState<Company | null>(null);
  const [store, setStore] = useState<BranchStore | null>(null);
  const [errors, setErrors] = useState<Record<string, Record<string, string>>>({});
  const [removeId, setRemoveId] = useState<string | null>(null);
  useEffect(() => {
    if (access?.kind !== "anonymous") return;
    const c = loadCompany();
    setCompany(c);
    if (c) setStore(prepareBranches(loadBranches(), c.branches));
    setLoaded(true);
  }, [access]);
  const [saveMessage, setSaveMessage] = useState("");
  useEffect(() => {
    if (store) saveBranches(store);
    setSaveMessage("");
  }, [store]);

  const handleSignOut = async () => {
    setSigningOut(true);
    await supabase.auth.signOut();
    setSigningOut(false);
    navigate({ to: "/anmelden", replace: true });
  };

  if (failed) return <SetupLoadFailure retry={retry} />;
  if (!access || (access.kind === "anonymous" && !loaded)) {
    return (
      <AppShell>
        <p className="loading-note">Einrichtung wird geladen …</p>
      </AppShell>
    );
  }
  if (access.kind === "admin") return <Navigate to="/administrator" replace />;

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
          <p className="loading-note">Einrichtung wird geladen …</p>
        </AppShell>
      );
    }
    return (
      <CompanySetupWizard
        state={companySetup}
        initialStep={companySetup.industry ? 2 : 1}
        onStateChange={setCompanySetup}
        onCompleted={() => navigate({ to: "/dashboard" })}
        onSignOut={handleSignOut}
        signingOut={signingOut}
      />
    );
  }

  if (!company || !store)
    return (
      <AppShell>
        <SetupProgress current={2} />
        <section className="coming-soon">
          <Info />
          <h2>Bitte zuerst Ihr Unternehmen anlegen</h2>
          <p>Standorte können Sie erfassen, sobald Schritt 1 ausgefüllt ist.</p>
          <Button variant="branch" asChild>
            <Link to="/einrichtung">
              <ArrowLeft />
              Zu Schritt 1
            </Link>
          </Button>
        </section>
      </AppShell>
    );

  const denominators = denominatorsFor(company.industry, store.otherLabel);
  const update = (id: string, patch: Partial<BranchDraft>) => {
    setStore(
      (s) => s && { ...s, branches: s.branches.map((b) => (b.id === id ? { ...b, ...patch } : b)) },
    );
    setErrors((e) => {
      const { [id]: _removed, ...rest } = e;
      return rest;
    });
  };
  const add = () => {
    const updated = { ...store, branches: [...store.branches, emptyBranch()] };
    saveBranches(updated);
    saveCompanyCount(company, updated.branches.length);
    setStore(updated);
    setCompany({ ...company, branches: updated.branches.length });
  };
  const remove = (id: string) => {
    const updated = { ...store, branches: store.branches.filter((b) => b.id !== id) };
    saveBranches(updated);
    const count = Math.min(company.branches, updated.branches.length);
    saveCompanyCount(company, count);
    setStore(updated);
    setCompany({ ...company, branches: count });
    setRemoveId(null);
  };
  const next = () => {
    if (store.branches.length !== company.branches) return;
    const found = validateBranches(store, company.industry);
    setErrors(found);
    if (Object.keys(found).length) {
      document
        .querySelector(".setup-field [aria-invalid=true]")
        ?.scrollIntoView({ block: "center" });
      return;
    }
    if (!saveBranches(store)) {
      setSaveMessage("Der Entwurf konnte nicht gespeichert werden.");
      return;
    }
    navigate({ to: "/kennzahlen" });
  };
  const extra = store.branches.length !== company.branches;

  return (
    <AppShell>
      <SetupProgress current={2} />
      <header className="page-heading setup-heading">
        <h1>Standorte erfassen</h1>
        <p>
          {company.name} · {company.industry}
        </p>
      </header>
      <p className="setup-hint">
        <Info size={16} />
        Bitte nur Gesamtzahlen eintragen – keine Angaben zu einzelnen Personen.
      </p>
      {extra && (
        <p className="setup-hint">
          <Info size={16} />
          Sie haben {store.branches.length} Standorte erfasst, in Schritt 1 waren {company.branches}{" "}
          angegeben. Entfernen Sie die überzähligen Standortentwürfe gezielt oder korrigieren Sie
          die Anzahl in Schritt 1.
        </p>
      )}
      {company.regional && (
        <p className="setup-hint">
          <Info size={16} />
          Regionalleitungen laden Sie später ein – Zugänge und Berechtigungen gibt es in diesem
          Prototyp noch nicht.
        </p>
      )}
      {company.industry === "Sonstige Branche" && (
        <div className="setup-card">
          <div className="setup-field">
            <label htmlFor="other-label">
              Bezeichnung Ihrer Vergleichsgröße <span className="required">*</span>
            </label>
            <input
              id="other-label"
              placeholder="z. B. Arbeitsplätze"
              value={store.otherLabel}
              maxLength={40}
              aria-invalid={!!errors["_label"]}
              onChange={(e) => {
                const v = e.target.value;
                setStore((s) => s && { ...s, otherLabel: v });
                setErrors(({ _label: _x, ...rest }) => rest);
              }}
            />
            {errors["_label"] && <p className="field-error">{errors["_label"]["otherLabel"]}</p>}
          </div>
        </div>
      )}
      <div className="setup-cards">
        {store.branches.map((branch, index) => {
          const e = errors[branch.id] ?? {};
          const fid = (k: string) => `${branch.id}-${k}`;
          return (
            <article className="setup-card" key={branch.id} aria-label={`Standort ${index + 1}`}>
              <div className="setup-card-head">
                <span className="branch-pin">
                  <MapPin />
                </span>
                <h2>Standort {index + 1}</h2>
                {store.branches.length > 1 && (
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    className="remove-button"
                    onClick={() => setRemoveId(branch.id)}
                  >
                    <Trash2 />
                    Entfernen
                  </Button>
                )}
              </div>
              {removeId === branch.id && (
                <div className="confirm-box" role="alertdialog" aria-label="Standort entfernen">
                  <p>„{branch.name || `Standort ${index + 1}`}“ mit allen Angaben entfernen?</p>
                  <div>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() => setRemoveId(null)}
                    >
                      Abbrechen
                    </Button>
                    <Button
                      type="button"
                      variant="destructive"
                      size="sm"
                      onClick={() => remove(branch.id)}
                    >
                      Ja, entfernen
                    </Button>
                  </div>
                </div>
              )}
              <div className="setup-grid">
                <Field id={fid("name")} label="Standortname" error={e["name"]}>
                  <input
                    id={fid("name")}
                    placeholder="z. B. Standort Innenstadt"
                    maxLength={80}
                    value={branch.name}
                    aria-invalid={!!e["name"]}
                    onChange={(ev) => update(branch.id, { name: ev.target.value })}
                  />
                </Field>
                <Field id={fid("city")} label="Ort" error={e["city"]}>
                  <input
                    id={fid("city")}
                    placeholder="z. B. Magdeburg"
                    maxLength={80}
                    value={branch.city}
                    aria-invalid={!!e["city"]}
                    onChange={(ev) => update(branch.id, { city: ev.target.value })}
                  />
                </Field>
                <Field id={fid("area")} label="Fläche in m²" error={e["area"]}>
                  <input
                    id={fid("area")}
                    inputMode="decimal"
                    placeholder="z. B. 450"
                    value={branch.area}
                    aria-invalid={!!e["area"]}
                    onChange={(ev) => update(branch.id, { area: ev.target.value })}
                  />
                </Field>
                {denominators.map((d) => (
                  <Field
                    key={d.key}
                    id={fid(d.key)}
                    label={d.label}
                    optional={d.optional}
                    error={e[d.key]}
                  >
                    <input
                      id={fid(d.key)}
                      inputMode="numeric"
                      placeholder="z. B. 120"
                      value={branch.counts[d.key] ?? ""}
                      aria-invalid={!!e[d.key]}
                      onChange={(ev) =>
                        update(branch.id, {
                          counts: { ...branch.counts, [d.key]: ev.target.value },
                        })
                      }
                    />
                  </Field>
                ))}
              </div>
            </article>
          );
        })}
      </div>
      <Button type="button" variant="outline" className="add-button" onClick={add}>
        <Plus />
        Weiteren Standort hinzufügen
      </Button>
      {Object.keys(errors).length > 0 && (
        <p className="field-error" role="alert">
          Bitte prüfen Sie die markierten Angaben.
        </p>
      )}
      <div className="setup-actions">
        <Button variant="outline" asChild>
          <Link to="/einrichtung">
            <ArrowLeft />
            Zurück
          </Link>
        </Button>
        <Button
          variant="outline"
          onClick={() => {
            clearSaveNotice();
            if (!saveBranches(store))
              return setSaveMessage("Der Entwurf konnte nicht gespeichert werden.");
            setSaveMessage("");
            showSaved();
          }}
        >
          Entwurf speichern
        </Button>
        <Button variant="gold" className="setup-submit" disabled={extra} onClick={next}>
          Weiter: Kennzahlen festlegen
          <ArrowRight />
        </Button>
      </div>
      <p role="status">{saveMessage}</p>
      <p className="form-footnote">
        Ihre Angaben werden automatisch nur in diesem Browser gespeichert.
      </p>
    </AppShell>
  );
}

function Field({
  id,
  label,
  error,
  optional,
  children,
}: {
  id: string;
  label: string;
  error?: string | undefined;
  optional?: boolean | undefined;
  children: React.ReactNode;
}) {
  return (
    <div className="setup-field">
      <label htmlFor={id}>
        {label}
        {!optional && <span className="required"> *</span>}
      </label>
      {children}
      {error && <p className="field-error">{error}</p>}
    </div>
  );
}
