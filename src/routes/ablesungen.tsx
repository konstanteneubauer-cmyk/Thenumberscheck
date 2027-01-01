import type { SiteUsage } from "@/lib/cleaning-sites";
import { CompanySignature } from "@/components/company-signature";
import { SignOutButton } from "@/components/sign-out-button";
import { BranchSelect } from "@/components/branch-select";
import { createFileRoute, redirect } from "@tanstack/react-router";
import { CompanyLink as Link, type CompanyScope } from "@/components/admin-company-view";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ClipboardList, History, MapPin } from "lucide-react";
import { useEffect, useState } from "react";
import { AppShell } from "@/components/app-shell";
import { CompanyHistory, HistoryEdits } from "@/components/company-history";
import { ReadingForm, type DraftProps, type ReadingDraft } from "@/components/reading-form";
import { Button } from "@/components/ui/button";
import { checkAccountAccess } from "@/lib/account-auth";
import { loadReadingSites } from "@/lib/company-readings";
import type { ReaderWorkspace } from "@/lib/reader-workspace";

export const Route = createFileRoute("/ablesungen")({
  ssr: false,
  head: () => ({
    meta: [
      { title: "Verlauf & Erfassung · TheNumbersCheck" },
      { name: "robots", content: "noindex" },
    ],
  }),
  beforeLoad: async () => {
    const access = await checkAccountAccess();
    if (access.kind === "admin")
      throw redirect({ to: "/administrator/registrierungsantraege", replace: true });
    if (access.kind !== "company_member") throw redirect({ to: "/anmelden", replace: true });
    if (access.role !== "leitung") throw redirect({ to: "/ablesung", replace: true });
    return { access };
  },
  component: CompanyReadingsPage,
});

function CompanyReadingsPage() {
  const { access } = Route.useRouteContext();
  return <CompanyReadings key={access.userId + ":" + access.companyId} access={access} />;
}

export function CompanyReadings({ access }: { access: CompanyScope }) {
  const [drafts, setDrafts] = useState(() => new Map<string, ReadingDraft>());
  const [edits] = useState(() => new HistoryEdits());
  const [selectedId, setSelectedId] = useState("");
  const [view, setView] = useState<"capture" | "history">("history");
  const sites = useQuery({
    queryKey: ["reading-sites", access.userId, access.companyId],
    queryFn: () => loadReadingSites(access.companyId),
    refetchInterval: 15_000,
  });
  const branches = sites.data?.branches ?? [];
  const selected = branches.find((site) => site.id === selectedId)
    ?? branches.find(site => site.cleaningSite?.kind === "warehouse")
    ?? branches[0];
  const draft = selected ? (drafts.get(selected.id) ?? null) : null;
  const setDraft: DraftProps["setDraft"] = (action) => {
    if (!selected) return;
    setDrafts((previous) => {
      const current = previous.get(selected.id) ?? null;
      const next = typeof action === "function" ? action(current) : action;
      if (current === next) return previous;
      const result = new Map(previous);
      if (next) result.set(selected.id, next);
      else result.delete(selected.id);
      return result;
    });
  };
  useEffect(() => {
    if (!sites.isSuccess) return;
    // Drop the former site's draft if it is no longer in the authorised list.
    setSelectedId(selected?.id ?? "");
    const available = new Set(sites.data.branches.map((b) => b.id));
    edits.keepBranches(available);
    setDrafts((previous) => {
      const kept = new Map([...previous].filter(([id]) => available.has(id)));
      return kept.size === previous.size ? previous : kept;
    });
  }, [selected?.id, sites.isSuccess, sites.data, edits]);

  return (
    <AppShell>
      <header className="dashboard-header">
        <div className="page-heading">
          <h1>Verlauf &amp; Erfassung</h1>
          <CompanySignature name={access.companyName} />
        </div>
        <SignOutButton />
      </header>
      {sites.isError ? (
        <section className="setup-card" role="alert">
          <p>Die Standortdaten konnten nicht geladen werden.</p>
          <Button variant="gold" onClick={() => void sites.refetch()}>
            Erneut versuchen
          </Button>
        </section>
      ) : !sites.data ? (
        <p className="loading-note" role="status">
          Standorte werden geladen …
        </p>
      ) : !branches.length ? (
        <section className="setup-card">
          <h2>Ersten Standort anlegen</h2>
          <p>Sobald Ihr Unternehmen einen Standort hat, können Sie dort ablesen.</p>
          <Button variant="gold" asChild>
            <Link to="/filialen">
              <MapPin /> Standort anlegen
            </Link>
          </Button>
        </section>
      ) : (
        <>
          {branches.length === 1 ? (
            <p className="reader-branch-note">
              <MapPin /> {selected?.name}
              {selected?.city && ` · ${selected.city}`}
            </p>
          ) : (
            <div className="setup-field company-reading-site">
              <label htmlFor="reading-site">Standort</label>
              <BranchSelect
                id="reading-site"
                branches={branches}
                value={selected?.id ?? ""}
                disabled={draft?.busy ?? false}
                onValueChange={setSelectedId}
              />
            </div>
          )}
          {selected && (
            <>
              {selected.cleaningSite?.kind === "customer" && (
                <p className="setup-hint">
                  Einsatzort bei der Kundschaft · Keine Zählerablesung erforderlich.
                </p>
              )}
              <div className="header-actions flex-wrap mb-4" role="group" aria-label="Ansicht">
                <Button
                  variant={view === "history" ? "gold" : "outline"}
                  aria-pressed={view === "history"}
                  disabled={draft?.busy ?? false}
                  onClick={() => setView("history")}
                >
                  <History /> Verlauf
                </Button>
                {selected.cleaningSite?.kind !== "customer" && (
                  <Button
                    variant={view === "capture" ? "gold" : "outline"}
                    aria-pressed={view === "capture"}
                    onClick={() => setView("capture")}
                  >
                    <ClipboardList /> Neue Erfassung
                  </Button>
                )}
              </div>
              <SiteReadings
                key={selected.id}
                userId={access.userId}
                companyId={access.companyId}
                site={selected}
                materials={sites.data.materials}
                draft={draft}
                setDraft={setDraft}
                edits={edits}
                historyVisible={selected.cleaningSite?.kind === "customer" || view === "history"}
              />
            </>
          )}
        </>
      )}
    </AppShell>
  );
}

function SiteReadings({
  site,
  materials,
  userId,
  companyId,
  historyVisible,
  edits,
  draft,
  setDraft,
}: DraftProps & {
  site: { id: string; name: string } & SiteUsage;
  materials: ReaderWorkspace["materials"];
  userId: string;
  companyId: string;
  historyVisible: boolean;
  edits: HistoryEdits;
}) {
  const queryClient = useQueryClient();
  const queryKey = ["site-readings", userId, companyId, site.id];
  return (
    <>
      {!historyVisible && (
        <ReadingForm
          title="Neue Erfassung"
          segmentedCategories
          draft={draft}
          setDraft={setDraft}
          companyId={companyId}
          branchId={site.id}
          cleaningSite={site.cleaningSite}
          materials={materials}
          onSaved={() => {
            void queryClient.invalidateQueries({ queryKey });
          }}
        />
      )}
      {historyVisible && (
        <CompanyHistory edits={edits} site={site} userId={userId} companyId={companyId} />
      )}
    </>
  );
}
