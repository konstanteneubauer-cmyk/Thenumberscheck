import { MetricItemEditor, useItemDrafts } from "@/components/metric-item-editor";
import { MaterialPriceFields, UtilityPriceFields } from "@/components/utility-price-fields";
import { changeMaterialUnit, enableMetricGroups } from "@/lib/setup";
import { createFileRoute, Link, Navigate, useNavigate } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { ArrowLeft, Check, Droplets, Info, Package, Sparkles, Trash2, Zap } from "lucide-react";
import { AppShell, SetupProgress } from "@/components/app-shell";
import { AccessStatusCard, CompanyBranchesView } from "@/components/cloud-workspace";
import { CompanySetupWizard } from "@/components/company-setup-wizard";
import { Button } from "@/components/ui/button";
import { supabase } from "@/integrations/supabase/client";
import { SetupLoadFailure } from "@/components/setup-access";
import { useSetupAccess } from "@/hooks/use-setup-access";
import type { Company } from "@/lib/demo";
import {
  customItem,
  defaultMetrics,
  groupLabels,
  loadBranches,
  loadCompany,
  loadMetrics,
  markComplete,
  saveMetrics,
  units,
  validateBranches,
  validateMetrics,
  type MetricConfig,
  type MetricGroup,
  type MetricItem,
} from "@/lib/setup";

export const Route = createFileRoute("/kennzahlen")({
  head: () => ({
    meta: [
      { title: "TheNumbersCheck – Kennzahlen festlegen" },
      { name: "description", content: "Legen Sie fest, welche Verbräuche Ihre Standorte melden." },
      { property: "og:title", content: "TheNumbersCheck – Kennzahlen" },
      { property: "og:description", content: "Verbrauchswerte einfach festlegen." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
  }),
  component: Kennzahlen,
});

const icons = { strom: Zap, wasser: Droplets, betriebsmittel: Package, zusatz: Sparkles };

function Kennzahlen() {
  const navigate = useNavigate();
  const drafts = useItemDrafts();
  const [loaded, setLoaded] = useState(false);
  const { access, companySetup, setCompanySetup, failed, retry } = useSetupAccess();
  const [signingOut, setSigningOut] = useState(false);
  const [company, setCompany] = useState<Company | null>(null);
  const [branchesOk, setBranchesOk] = useState(false);
  const [config, setConfig] = useState<MetricConfig | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (access?.kind !== "anonymous") return;
    const c = loadCompany();
    setCompany(c);
    const b = loadBranches();
    setBranchesOk(
      !!c &&
        !!b &&
        b.branches.length > 0 &&
        Object.keys(validateBranches(b, c.industry)).length === 0,
    );
    if (c) setConfig(enableMetricGroups(loadMetrics() ?? defaultMetrics(c.industry)));
    setLoaded(true);
  }, [access]);

  useEffect(() => {
    if (config) saveMetrics(config);
  }, [config]);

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
    return (
      <AppShell>
        <CompanyBranchesView access={access} onSignOut={handleSignOut} />
      </AppShell>
    );
  }

  if (access.kind === "company_member" && access.role === "leitung") {
    if (!companySetup) {
      return (
        <AppShell>
          <p className="loading-note">Einrichtung wird geladen …</p>
        </AppShell>
      );
    }
    const startStep: 1 | 2 | 3 = companySetup.branches.some((b) => b.persisted)
      ? 3
      : companySetup.industry
        ? 2
        : 1;
    return (
      <CompanySetupWizard
        state={companySetup}
        initialStep={startStep}
        onStateChange={setCompanySetup}
        onCompleted={() => navigate({ to: "/dashboard" })}
        onSignOut={handleSignOut}
        signingOut={signingOut}
      />
    );
  }

  if (!company || !config || !branchesOk)
    return (
      <AppShell>
        <SetupProgress current={3} />
        <section className="coming-soon">
          <Info />
          <h2>Bitte zuerst Ihre Standorte erfassen</h2>
          <p>Kennzahlen legen Sie fest, sobald Schritt {company ? 2 : 1} vollständig ist.</p>
          <Button variant="branch" asChild>
            <Link to={company ? "/filialen" : "/einrichtung"}>
              <ArrowLeft />
              Zu Schritt {company ? 2 : 1}
            </Link>
          </Button>
        </section>
      </AppShell>
    );

  const setItems = (fn: (items: MetricItem[]) => MetricItem[]) =>
    setConfig((c) => c && { ...c, items: fn(c.items) });
  const finish = () => {
    const pending = drafts.pendingItems();
    if (!pending) return setError("Bitte Artikel und Einheit vollständig angeben.");
    const next = { ...config, items: [...config.items, ...pending] };
    const validationError = validateMetrics(next);
    if (validationError) return setError(validationError);
    if (!saveMetrics(next)) return setError("Die Kennzahlen konnten nicht gespeichert werden.");
    markComplete();
    navigate({ to: "/dashboard" });
  };
  const industryChanged = config.industry !== company.industry;

  return (
    <AppShell>
      <SetupProgress current={3} />
      <header className="page-heading setup-heading">
        <h1>Kennzahlen festlegen</h1>
        <p>
          Welche Artikel sollen Ihre Standorte erfassen – und in welcher Bestell- bzw.
          Verpackungseinheit?
        </p>
      </header>
      {industryChanged && (
        <p className="setup-hint">
          <Info size={16} />
          Ihre Branche wurde geändert.{" "}
          <Button
            variant="link"
            className="inline-link"
            onClick={() =>
              setConfig(
                (c) =>
                  c && {
                    ...c,
                    industry: company.industry,
                    items: [
                      ...defaultMetrics(company.industry).items,
                      ...c.items.filter((i) => i.custom),
                    ],
                  },
              )
            }
          >
            Vorschläge für {company.industry} übernehmen
          </Button>
        </p>
      )}
      <div className="metric-groups">
        {(Object.keys(groupLabels) as MetricGroup[]).map((g) => {
          const Icon = icons[g];
          const on = config.groups[g];
          const list = config.items.filter((i) => i.group === g);
          return (
            <section key={g} className={`setup-card metric-group ${on ? "on" : ""}`}>
              <div className="setup-card-head">
                <span className="branch-pin">
                  <Icon />
                </span>
                <div>
                  <h2>{groupLabels[g].title}</h2>
                  <p>{groupLabels[g].text}</p>
                </div>
              </div>
              {(g === "strom" || g === "wasser") && (
                <UtilityPriceFields
                  utility={g}
                  prices={config.prices}
                  branches={loadBranches()?.branches ?? []}
                  onChange={(prices) => setConfig((prev) => prev && { ...prev, prices })}
                />
              )}
              {(g === "betriebsmittel" || g === "zusatz") && (
                <div className="metric-items">
                  {list.length === 0 && (
                    <p className="muted">Noch keine Artikel – fügen Sie unten einen hinzu.</p>
                  )}
                  {list.map((i) => (
                    <div key={i.id} className="metric-item">
                      <input
                        type="checkbox"
                        aria-label={`${i.name} erfassen`}
                        checked={i.active}
                        onChange={() =>
                          setItems((items) =>
                            items.map((x) => (x.id === i.id ? { ...x, active: !x.active } : x)),
                          )
                        }
                      />
                      <span>{i.name}</span>
                      <select
                        className="metric-unit-select"
                        aria-label={`Erfassungseinheit für ${i.name}`}
                        disabled={!i.active}
                        value={units.includes(i.unit) ? i.unit : "__custom"}
                        onChange={(e) =>
                          setItems((items) =>
                            items.map((x) =>
                              x.id === i.id
                                ? changeMaterialUnit(
                                    x,
                                    e.target.value === "__custom" ? "" : e.target.value,
                                  )
                                : x,
                            ),
                          )
                        }
                      >
                        {units.map((u) => (
                          <option value={u} key={u}>
                            {u}
                          </option>
                        ))}
                        <option value="__custom">Andere Einheit …</option>
                      </select>
                      {!units.includes(i.unit) && (
                        <input
                          className="metric-custom-unit"
                          aria-label={`Eigene Einheit für ${i.name}`}
                          placeholder="Einheit eingeben"
                          maxLength={35}
                          disabled={!i.active}
                          value={i.unit}
                          onChange={(e) =>
                            setItems((items) =>
                              items.map((x) =>
                                x.id === i.id ? changeMaterialUnit(x, e.target.value) : x,
                              ),
                            )
                          }
                        />
                      )}{" "}
                      {i.custom && (
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon"
                          aria-label={`${i.name} entfernen`}
                          onClick={() => setItems((items) => items.filter((x) => x.id !== i.id))}
                        >
                          <Trash2 />
                        </Button>
                      )}
                      {i.active && i.unit.trim() && (
                        <MaterialPriceFields
                          item={i}
                          branches={loadBranches()?.branches ?? []}
                          update={(tariff) =>
                            setItems((items) =>
                              items.map((item) => (item.id === i.id ? { ...item, tariff } : item)),
                            )
                          }
                        />
                      )}
                    </div>
                  ))}
                  <MetricItemEditor
                    {...drafts.editor(g)}
                    onAdd={(name, unit) =>
                      setItems((items) => [...items, customItem(g, name, unit)])
                    }
                  />
                </div>
              )}
            </section>
          );
        })}
      </div>
      <p className="setup-hint">
        <Info size={16} />
        Sie legen für jeden Artikel die Einheit fest, zum Beispiel Rollen, Flaschen oder Kartons.
        Der Standort meldet ganze Gebinde. Bereits gespeicherte Mengen behalten ihre damalige
        Einheit; bei einem Einheitenwechsel wird nicht automatisch umgerechnet.
      </p>
      {error && (
        <p className="field-error" role="alert">
          {error}
        </p>
      )}
      <div className="setup-actions">
        <Button variant="outline" asChild>
          <Link to="/filialen">
            <ArrowLeft />
            Zurück
          </Link>
        </Button>
        <Button variant="gold" className="setup-submit" onClick={finish}>
          Einrichtung abschließen
          <Check />
        </Button>
      </div>
      <p className="form-footnote">
        Die monatliche Meldung folgt in einer späteren Phase. Alles bleibt nur in diesem Browser.
      </p>
    </AppShell>
  );
}
