import { createFileRoute, Link, redirect } from "@tanstack/react-router";
import { useInfiniteQuery, useQuery, useQueryClient } from "@tanstack/react-query";
import { ClipboardList, History, MapPin } from "lucide-react";
import { useState } from "react";
import { AppShell } from "@/components/app-shell";
import { ReadingForm, ReadingHistory } from "@/components/reading-form";
import { Button } from "@/components/ui/button";
import { checkAccountAccess } from "@/lib/account-auth";
import { loadReadingSites, loadSiteReadings, type HistoryCursor } from "@/lib/company-readings";
import type { ReaderWorkspace } from "@/lib/reader-workspace";

export const Route = createFileRoute("/ablesungen")({
  ssr: false,
  head: () => ({
    meta: [{ title: "Ablesungen · TheNumbersCheck" }, { name: "robots", content: "noindex" }],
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
  const [selectedId, setSelectedId] = useState("");
  const [view, setView] = useState<"capture" | "history">("capture");
  const sites = useQuery({
    queryKey: ["reading-sites", access.userId, access.companyId],
    queryFn: () => loadReadingSites(access.companyId),
  });
  const branches = sites.data?.branches ?? [];
  const selected =
    branches.length === 1 ? branches[0] : branches.find((site) => site.id === selectedId);

  return (
    <AppShell>
      <header className="dashboard-header">
        <div className="page-heading">
          <h1>Ablesungen</h1>
          <p>{access.companyName}</p>
        </div>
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
              <select
                id="reading-site"
                value={selected?.id ?? ""}
                onChange={(event) => setSelectedId(event.target.value)}
              >
                <option value="">Standort auswählen</option>
                {branches.map((site) => (
                  <option value={site.id} key={site.id}>
                    {site.name}
                    {site.city && ` · ${site.city}`}
                  </option>
                ))}
              </select>
            </div>
          )}
          {selected && (
            <>
              <div className="header-actions flex-wrap mb-4" role="group" aria-label="Ansicht">
                <Button
                  variant={view === "capture" ? "gold" : "outline"}
                  aria-pressed={view === "capture"}
                  onClick={() => setView("capture")}
                >
                  <ClipboardList /> Neue Ablesung
                </Button>
                <Button
                  variant={view === "history" ? "gold" : "outline"}
                  aria-pressed={view === "history"}
                  onClick={() => setView("history")}
                >
                  <History /> Verlauf
                </Button>
              </div>
              <SiteReadings
                key={selected.id}
                userId={access.userId}
                companyId={access.companyId}
                site={selected}
                materials={sites.data.materials}
                historyVisible={view === "history"}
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
}: {
  site: { id: string; name: string };
  materials: ReaderWorkspace["materials"];
  userId: string;
  companyId: string;
  historyVisible: boolean;
}) {
  const queryClient = useQueryClient();
  const [saved, setSaved] = useState(false);
  const queryKey = ["site-readings", userId, companyId, site.id];
  const history = useInfiniteQuery({
    queryKey,
    queryFn: ({ pageParam }) => loadSiteReadings(site.id, pageParam),
    initialPageParam: null as HistoryCursor | null,
    getNextPageParam: (page) => page.next,
    enabled: historyVisible,
  });
  return (
    <>
      {saved && (
        <p className="cloud-feedback reader-feedback" role="status">
          Ablesung für {site.name} gespeichert.
        </p>
      )}
      <div hidden={historyVisible}>
        <ReadingForm
          branchId={site.id}
          materials={materials}
          onStart={() => setSaved(false)}
          onSaved={() => {
            setSaved(true);
            void queryClient.invalidateQueries({ queryKey });
          }}
        />
      </div>
      {historyVisible && (
        <>
          {history.data && (
            <ReadingHistory
              branchName={site.name}
              readings={history.data.pages.flatMap((page) => page.readings)}
            />
          )}
          {history.isError ? (
            <div className="setup-card" role="alert">
              <p>Der Verlauf konnte nicht vollständig geladen werden.</p>
              <Button
                variant="gold"
                onClick={() =>
                  void (history.isFetchNextPageError ? history.fetchNextPage() : history.refetch())
                }
              >
                Erneut versuchen
              </Button>
            </div>
          ) : history.isPending ? (
            <p className="loading-note" role="status">
              Verlauf wird geladen …
            </p>
          ) : (
            history.hasNextPage && (
              <Button
                variant="gold"
                disabled={history.isFetching}
                onClick={() => void history.fetchNextPage()}
              >
                Weitere Ablesungen laden
              </Button>
            )
          )}
        </>
      )}
    </>
  );
}
