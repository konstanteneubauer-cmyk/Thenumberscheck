import { jobSearch } from "@/components/admin-company-view";
import { useReadingRefresh } from "@/hooks/use-reading-refresh";
import { clearSaveNotice, showSaved } from "@/lib/save-notice";
import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useMemo, useState, type FormEvent } from "react";
import { ArrowLeft, Save } from "lucide-react";
import { AppShell } from "@/components/app-shell";
import {
  AdminCompanyContext,
  adminDestination,
  adminSearch,
  type AdminCompanyView,
  type ComparisonSearch,
} from "@/components/admin-company-view";
import { CompanySetupWizard } from "@/components/company-setup-wizard";
import { Button } from "@/components/ui/button";
import { fetchAdminRole } from "@/lib/admin-auth";
import {
  adminCompanyDashboardState,
  correctBranch,
  correctCompany,
  loadAdminCompany,
  type AdminBranch,
  type AdminCompanyWorkspace,
} from "@/lib/admin-companies";
import { branchNumberInput } from "@/lib/setup";
import { supabase } from "@/integrations/supabase/client";
import { LeadershipDashboard } from "./dashboard";
import { SavingsView } from "./sparpotential";
import { ComparisonView } from "./uebersichten";
import { InventoryView } from "./betriebsmittel";
import { CompanyReadings } from "./ablesungen";
import { TeamPage } from "./team";
import { JobsView } from "./einsaetze";
import { CompanySettings } from "./einstellungen";

export const Route = createFileRoute("/administrator/unternehmen/$companyId")({
  ssr: false,
  validateSearch: adminSearch,
  head: () => ({
    meta: [
      { title: "TheNumbersCheck – Unternehmensbetreuung" },
      { name: "description", content: "Geschützte Betreuung freigeschalteter TNC-Unternehmen." },
      { property: "og:title", content: "TheNumbersCheck – Unternehmensbetreuung" },
      {
        property: "og:description",
        content: "Unternehmensdaten, Standorte und gespeicherte Verbrauchsmeldungen.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
      { name: "robots", content: "noindex" },
    ],
  }),
  component: CompanyPage,
});

function CompanyPage() {
  const { companyId } = Route.useParams();
  const search = Route.useSearch();
  return <CompanyWorkspace key={companyId} companyId={companyId} search={search} />;
}

export function CompanyWorkspace({
  companyId,
  search,
}: {
  companyId: string;
  search: ReturnType<typeof adminSearch>;
}) {
  const query = useQuery({
    queryKey: ["tnc-admin-company", companyId],
    queryFn: async () => {
      // The parent uses tnc_is_platform_admin. The workspace RPC checks the
      // caller again and verifies the selected company before rendering.
      const { data, error } = await supabase.auth.getUser();
      if (error || !data.user) throw new Error("Bitte erneut anmelden.");
      const [workspace, role] = await Promise.all([
        loadAdminCompany(companyId),
        fetchAdminRole().catch(() => null),
      ]);
      return { userId: data.user.id, workspace, canReadJobs: role === "owner" };
    },
    retry: false,
    gcTime: 0,
    staleTime: 0,
    refetchInterval: 15_000,
  });
  const result = query.isError || !query.isFetchedAfterMount ? null : query.data;
  if (!result) {
    return (
      <AppShell adminOnlyNav>
        <Button variant="link" asChild>
          <Link to="/administrator/unternehmen">
            <ArrowLeft /> Zurück zur Unternehmensliste
          </Link>
        </Button>
        {query.isError ? (
          <section role="alert">
            <p className="field-error">{query.error.message}</p>
            <Button variant="gold" onClick={() => void query.refetch()}>
              Erneut versuchen
            </Button>
          </section>
        ) : (
          <p className="loading-note" role="status">
            Unternehmensdaten werden geladen …
          </p>
        )}
      </AppShell>
    );
  }

  const view = {
    companyId,
    companyName: result.workspace.company.name,
    userId: result.userId,
    canReadJobs: result.canReadJobs,
    path: "/" + (search.ansicht ?? "dashboard"),
  };
  return (
    <AdminCompanyContext.Provider value={view} key={view.userId + ":" + companyId}>
      <CompanySection view={view} workspace={result.workspace} search={search} />
    </AdminCompanyContext.Provider>
  );
}

function CompanySection({
  view,
  workspace,
  search,
}: {
  view: AdminCompanyView;
  workspace: AdminCompanyWorkspace;
  search: ComparisonSearch;
}) {
  useReadingRefresh(view.userId, view.companyId, true);
  const navigate = useNavigate();
  const setup = useMemo(() => adminCompanyDashboardState(workspace), [workspace]);
  const open = (path: string) => void navigate(adminDestination(view.companyId, path));

  switch (view.path) {
    case "/sparpotential":
      return <SavingsView access={view} />;
    case "/uebersichten":
      return <ComparisonView key={JSON.stringify(search)} access={view} target={search} />;
    case "/betriebsmittel":
      return <InventoryView access={view} />;
    case "/ablesungen":
      return <CompanyReadings access={view} />;
    case "/team":
      return <TeamPage />;
    case "/einsaetze":
      return view.canReadJobs ? (
        <JobsView access={view} target={jobSearch({ ...search })} />
      ) : (
        <AppShell>
          <p role="alert">Keine Berechtigung für Einsätze und Personalkosten.</p>
        </AppShell>
      );
    case "/einstellungen":
      return <CompanySettings access={view} />;
    case "/kennzahlen":
    case "/filialen":
    case "/einrichtung":
      // Never start customer onboarding in the administrator's session.
      if (!setup.setupCompleted) {
        return (
          <AppShell>
            <p role="status">
              Die Unternehmensleitung hat die Einrichtung noch nicht abgeschlossen.
            </p>
            <Button variant="gold" onClick={() => open("/einstellungen")}>
              Zurück zu den Einstellungen
            </Button>
          </AppShell>
        );
      }
      return (
        <CompanySetupWizard
          key={view.path}
          state={setup}
          initialStep={view.path === "/kennzahlen" ? 3 : view.path === "/filialen" ? 2 : 1}
          onStateChange={() => {}}
          onCompleted={() => open("/einstellungen")}
          onSignOut={() => open("/dashboard")}
        />
      );
    case "/korrekturen":
      return (
        <AppShell>
          <header className="page-heading">
            <h1>Admin-Korrekturen</h1>
          </header>
          <CompanyCorrection workspace={workspace} />
          <section className="branch-section">
            <h2>Standorte</h2>
            <p className="form-footnote">
              Ort und Fläche können korrigiert werden. Standortnamen und IDs bleiben geschützt.
            </p>
            {workspace.branches.length === 0 ? (
              <p className="admin-empty-state">Noch kein Standort angelegt.</p>
            ) : (
              <div className="branch-list">
                {workspace.branches.map((branch) => (
                  <BranchCorrection key={branch.id} branch={branch} companyId={view.companyId} />
                ))}
              </div>
            )}
          </section>
        </AppShell>
      );
    default:
      return (
        <LeadershipDashboard
          access={view}
          companySetup={setup}
          onEdit={(step) => open(step === 2 ? "/filialen" : "/kennzahlen")}
        />
      );
  }
}

function useCorrection(companyId: string) {
  const queryClient = useQueryClient();
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  async function save(action: () => Promise<void>) {
    if (saving) return;
    clearSaveNotice();
    setSaving(true);
    setError("");
    try {
      await action();
      showSaved();
      await queryClient.invalidateQueries({ queryKey: ["tnc-admin-company", companyId] });
      await queryClient.invalidateQueries({ queryKey: ["tnc-admin-companies"] });
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Nicht gespeichert.");
    } finally {
      setSaving(false);
    }
  }
  return { saving, error, save, clear: () => setError("") };
}

function CompanyCorrection({ workspace }: { workspace: AdminCompanyWorkspace }) {
  const [name, setName] = useState(workspace.company.name);
  const correction = useCorrection(workspace.company.id);
  return (
    <section className="admin-company-overview">
      <h2>Einstellungen</h2>
      <form
        className="admin-correction-form"
        onSubmit={(event: FormEvent) => {
          event.preventDefault();
          void correction.save(() => correctCompany(workspace.company.id, name));
        }}
      >
        <div className="setup-field">
          <label htmlFor="admin-company-name">Unternehmensname</label>
          <input
            id="admin-company-name"
            value={name}
            maxLength={120}
            disabled={correction.saving}
            onChange={(event) => {
              setName(event.target.value);
              correction.clear();
            }}
            required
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
      <p className="form-footnote">
        Konten, Login-Daten, Rollen sowie Preis- und Gebindeversionen werden hier nicht verwaltet.
      </p>
    </section>
  );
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
