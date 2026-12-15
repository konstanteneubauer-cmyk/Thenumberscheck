import { formatReadingValue } from "@/lib/reading-value";
import { clearSaveNotice, showSaved } from "@/lib/save-notice";
import { useHistoryMonth } from "@/hooks/use-history-month";
import { inHistoryWindow } from "@/lib/history-window";
import { countedUnit } from "@/lib/material-unit";
import { createFileRoute, Link } from "@tanstack/react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState, type FormEvent } from "react";
import { ArrowLeft, Save, MapPin, Building2, ClipboardList, Settings, LayoutGrid } from "lucide-react";
import { AppShell } from "@/components/app-shell";
import { CompanyDashboard } from "@/components/company-dashboard";
import { Button } from "@/components/ui/button";
import { adminCompanyDashboardState, correctBranch, correctCompany, loadAdminCompany, type AdminBranch, type AdminCompanyWorkspace } from "@/lib/admin-companies";
import { formatDateDe } from "@/lib/account-auth";
import { branchNumberInput } from "@/lib/setup";

export const Route = createFileRoute("/administrator/unternehmen/$companyId")({
  ssr: false,
  head: () => ({ meta: [
    { title: "TheNumbersCheck – Unternehmensbetreuung" },
    { name: "description", content: "Geschützte Betreuung freigeschalteter TNC-Unternehmen." },
    { property: "og:title", content: "TheNumbersCheck – Unternehmensbetreuung" },
    { property: "og:description", content: "Unternehmensdaten, Standorte und gespeicherte Verbrauchsmeldungen." },
    { property: "og:type", content: "website" },
    { name: "twitter:card", content: "summary" },
    { name: "robots", content: "noindex" },
  ] }),
  component: CompanyPage,
});

function CompanyPage() {
  const { companyId } = Route.useParams();
  return <CompanyWorkspace key={companyId} companyId={companyId} />;
}

const tabs = [
  { key: "overview", label: "Übersicht", icon: LayoutGrid },
  { key: "branches", label: "Standorte", icon: MapPin },
  { key: "readings", label: "Monatsmeldungen", icon: ClipboardList },
  { key: "dashboard", label: "Dashboard", icon: LayoutGrid },
  { key: "settings", label: "Einstellungen", icon: Settings },
] as const;

function CompanyWorkspace({ companyId }: { companyId: string }) {
  const [tab, setTab] = useState<(typeof tabs)[number]["key"]>("overview");
  const query = useQuery({ queryKey: ["tnc-admin-company", companyId], queryFn: () => loadAdminCompany(companyId), retry: false, staleTime: 0 });
  // Keep the current company's form mounted while its saved values refresh.
  const loading = query.isPending || (query.isFetching && !query.isFetchedAfterMount);
  const workspace = query.isError || loading ? null : query.data;
  const current = useHistoryMonth();
  const visibleReadings =
    workspace?.readings.filter((r) => inHistoryWindow(r.recorded_at, current)) ?? [];
  return <AppShell adminOnlyNav>
    <div className="admin-company-access">
      <strong>Admin-Zugriff · {workspace?.company.name ?? "Unternehmen wird geprüft …"}</strong>
      <Button variant="link" asChild><Link to="/administrator/unternehmen"><ArrowLeft size={16} />Zurück zur Unternehmensliste</Link></Button>
    </div>
    {loading ? <p className="loading-note" role="status">Unternehmensdaten werden geladen …</p> : query.isError ? <p className="field-error" role="alert">{query.error.message}</p> : workspace && <>
      <header className="page-heading"><h1>{workspace.company.name}</h1></header>
      <nav className="admin-company-tabs" aria-label="Unternehmensbereiche">{tabs.map(item => <Button key={item.key} variant={tab === item.key ? "gold" : "outline"} aria-pressed={tab === item.key} onClick={() => setTab(item.key)}><item.icon size={17} />{item.label}</Button>)}</nav>
      {tab === "overview" && <section className="admin-company-overview"><h2><Building2 size={22} />Unternehmensübersicht</h2><dl><div><dt>Gespeicherte Standorte</dt><dd>{workspace.branches.length}</dd></div><div><dt>Verbrauchsdatensätze im Auszug</dt><dd>{visibleReadings.length}</dd></div></dl><p>Verbrauchsauswertungen und vollständige Monatsberichte sind noch in Entwicklung.</p></section>}
      {tab === "branches" && <section className="branch-section"><h2>Standorte</h2><p className="form-footnote">Ort und Fläche können korrigiert werden. Standortnamen und IDs bleiben geschützt.</p>{workspace.branches.length === 0 ? <p className="admin-empty-state">Noch kein Standortn angelegt.</p> : <div className="branch-list">{workspace.branches.map(branch => <BranchCorrection key={branch.id} branch={branch} companyId={companyId} />)}</div>}</section>}
            {tab === "readings" && (
              <section className="branch-section">
                <h2>Gespeicherte Verbrauchsmeldungen</h2>
                <p className="form-footnote">
                  Die neuesten maximal 100 Verbrauchsdatensätze; keine vollständige
                  Monatsauswertung. Die lokale Monatsmeldungs-Demo ist nicht mit diesen
                  Unternehmensdaten verbunden.
                </p>
                {visibleReadings.length === 0 ? (
                  <p className="admin-empty-state">Noch keine Verbrauchsmeldungen gespeichert.</p>
                ) : (
                  <div className="branch-list">
                    {visibleReadings.map((reading) => (
                      <article className="branch-card p-4" key={reading.id}>
                        <strong>
                          {
                            workspace.branches.find((branch) => branch.id === reading.branch_id)
                              ?.name
                          }
                        </strong>
                        <p>
                          {reading.reading_type} · {formatReadingValue(reading.value)}{" "}
                          {countedUnit(Number(reading.value), reading.unit)} ·{" "}
                          {formatDateDe(reading.recorded_at)}
                        </p>
                        {reading.note && <p>{reading.note}</p>}
                      </article>
                    ))}
                  </div>
                )}
              </section>
            )}
      {tab === "settings" && <CompanyCorrection workspace={workspace} />}
      {tab === "dashboard" && <><CompanyDashboard key={companyId} state={adminCompanyDashboardState(workspace)} onEdit={() => setTab("branches")} /><p className="form-footnote">Gespeicherte Verbrauchswerte insgesamt: {workspace.reading_total.toLocaleString("de-DE")} · Einzelwerte sind keine abgeschlossenen Monatsmeldungen. Monatsauswertung und Verbrauchsprüfung sind noch in Entwicklung.</p></>}
    </>}
  </AppShell>;
}

function useCorrection(companyId: string) {
  const queryClient = useQueryClient();
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  async function save(action: () => Promise<void>) {
    if (saving) return;
    clearSaveNotice();
    setSaving(true); setError("");
    try {
      await action();
      showSaved();
      await queryClient.invalidateQueries({ queryKey: ["tnc-admin-company", companyId] });
      await queryClient.invalidateQueries({ queryKey: ["tnc-admin-companies"] });
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Nicht gespeichert."); }
    finally { setSaving(false); }
  }
  return { saving, error, save, clear: () => setError("") };
}

function CompanyCorrection({ workspace }: { workspace: AdminCompanyWorkspace }) {
  const [name, setName] = useState(workspace.company.name);
  const correction = useCorrection(workspace.company.id);
  return <section className="admin-company-overview"><h2>Einstellungen</h2><form className="admin-correction-form" onSubmit={(event: FormEvent) => { event.preventDefault(); void correction.save(() => correctCompany(workspace.company.id, name)); }}><div className="setup-field"><label htmlFor="admin-company-name">Unternehmensname</label><input id="admin-company-name" value={name} maxLength={120} disabled={correction.saving} onChange={event => { setName(event.target.value); correction.clear(); }} required /></div><Button type="submit" variant="gold" disabled={correction.saving}><Save size={17} />{correction.saving ? "Wird gespeichert …" : "Korrektur speichern"}</Button></form>{correction.error && <p role="alert" className="field-error">{correction.error}</p>}<p className="form-footnote">Konten, Login-Daten, Rollen sowie Preis- und Gebindeversionen werden hier nicht verwaltet.</p></section>;
}

function BranchCorrection({ branch, companyId }: { branch: AdminBranch; companyId: string }) {
  const [city, setCity] = useState(branch.city ?? "");
  const [area, setArea] = useState(branchNumberInput(branch.area_sqm));
  const [original, setOriginal] = useState(branch);
  const saveBranch = async () => {
    const saved = await correctBranch(companyId, original, city, area);
    setOriginal(saved);
    setCity(saved.city ?? "");
    setArea(branchNumberInput(saved.area_sqm));
  };
  const correction = useCorrection(companyId);
  return (
    <article className="branch-card admin-branch-correction">
      <h3>{branch.name}</h3>
      <form
        className="admin-correction-form"
        onSubmit={(event) => {
          event.preventDefault();
          void correction.save(saveBranch);
        }}
      >
        <div className="setup-field">
          <label htmlFor={`${branch.id}-city`}>Ort</label>
          <input
            id={`${branch.id}-city`}
            value={city}
            maxLength={80}
            disabled={correction.saving}
            onChange={(event) => {
              setCity(event.target.value);
              correction.clear();
            }}
          />
        </div>
        <div className="setup-field">
          <label htmlFor={`${branch.id}-area`}>Fläche in m²</label>
          <input
            id={`${branch.id}-area`}
            inputMode="decimal"
            value={area}
            disabled={correction.saving}
            onChange={(event) => {
              setArea(event.target.value);
              correction.clear();
            }}
          />
        </div>
        <Button type="submit" variant="gold" disabled={correction.saving}>
          <Save size={17} />
          {correction.saving ? "Wird gespeichert …" : "Korrektur speichern"}
        </Button>
      </form>
      {correction.error && (
        <p role="alert" className="field-error">
          {correction.error}
        </p>
      )}
    </article>
  );
}
