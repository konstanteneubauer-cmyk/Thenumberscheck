import { RecentReadings } from "./recent-readings";
import { useQuery } from "@tanstack/react-query";
import { loadTeamWorkspace } from "@/lib/team-access";
import { useState } from "react";
import { Building2, MapPin, FileCheck2, Hourglass, TriangleAlert, CircleCheck, CalendarDays, Megaphone, Info, Store, ArrowRight, ChevronDown, Pencil } from "lucide-react";
import { Button } from "@/components/ui/button";
import { denominatorsFor } from "@/lib/setup";
import type { CompanySetupState } from "@/lib/company-setup";

function BranchReaders({ companyId, branchId }: { companyId: string; branchId: string }) {
  const team = useQuery({
    queryKey: ["dashboard-team", companyId],
    queryFn: async () => {
      const workspace = await loadTeamWorkspace();
      if (workspace.company.id !== companyId) throw new Error("Unternehmenszuordnung fehlt.");
      return workspace.readers;
    },
  });
  const names = (team.data ?? [])
    .filter(reader => reader.active && reader.branch_id === branchId)
    .map(reader => {
      const [first, last] = (reader.alias ?? "").split(".");
      return { name: [first, last].filter(Boolean).join(" ") || "Name nicht hinterlegt", sort: last || first || "" };
    })
    .sort((a, b) => a.sort.localeCompare(b.sort, "de") || a.name.localeCompare(b.name, "de"));
  return <div aria-live="polite">
    <span>Ableser</span>
    <strong>{team.isError ? "Ableser konnten nicht geladen werden." : team.isPending ? "Wird geladen …"
      : names.length ? names.map(reader => reader.name).join(", ") : "Keine Ableser zugewiesen"}</strong>
  </div>;
}

/** Monthly submission/review does not yet exist for centrally stored readings. */
export function getCompanyDashboardSummary(state: CompanySetupState) {
  const total = state.branches.filter(branch => branch.persisted).length;
  return { total, complete: 0, missing: total, flagged: 0 };
}

export function CompanyDashboard({ state: companySetup, onEdit, focusOnActions = false }: {
  state: CompanySetupState;
  onEdit?: (step: 2 | 3) => void;
  focusOnActions?: boolean;
}) {
  const [expanded, setExpanded] = useState<string | null>(null);
  const summary = getCompanyDashboardSummary(companySetup);
    const persistedBranches = companySetup.branches.filter((b) => b.persisted);
    const cloudDenominators = denominatorsFor(companySetup.industry, companySetup.otherCapacityLabel);
    const cloudStats = [
      { title: "Standorte gesamt", value: summary.total, icon: MapPin, decoration: Building2, tone: "gold" },
      { title: "Meldungen eingegangen", value: summary.complete, icon: FileCheck2, decoration: CircleCheck, tone: "blue" },
      { title: "Fehlende Meldungen", value: summary.missing, icon: Hourglass, decoration: Hourglass, tone: "gold" },
      { title: "Auffällige Standorte", value: summary.flagged, icon: TriangleAlert, decoration: TriangleAlert, tone: "red" },
    ];

  const sitesWithoutArea = persistedBranches.filter((branch) => {
    const area = Number(branch.area.replace(",", "."));
    return !Number.isFinite(area) || area <= 0;
  });

  return <>
      {focusOnActions ? (
        <section className="report-panel" aria-labelledby="company-today-heading">
          <h2 id="company-today-heading"><Megaphone aria-hidden="true" size={23} />Heute wichtig</h2>
          {sitesWithoutArea.length > 0 && onEdit ? (
            <div className="flex flex-wrap items-center gap-3">
              <p>{sitesWithoutArea.length === 1
                ? `Für ${sitesWithoutArea[0]?.name} fehlt die Fläche für den Verbrauchsvergleich.`
                : `Für ${sitesWithoutArea.length} Standorte fehlt die Fläche für den Verbrauchsvergleich.`}</p>
              <Button type="button" variant="gold" onClick={() => onEdit(2)}>
                Fläche ergänzen <ArrowRight />
              </Button>
            </div>
          ) : (
            <p className="text-muted-foreground">Verbrauchsprüfung noch nicht verfügbar.</p>
          )}
        </section>
      ) : (
        <>

        <div className="period-row">
          <span className="prototype-label">
            <span />
            {companySetup.industry ? `${companySetup.industry} · ${companySetup.companyName}` : companySetup.companyName}
          </span>
          <div className="period-display">
            <CalendarDays size={15} />
            Monatsauswertung noch nicht verfügbar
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
              Ihre Standorte sind zentral gespeichert. Monatsauswertung und Verbrauchsprüfung sind noch in Entwicklung.
            </span>
          </div>
        </section>
        </>
      )}
        <section className="branch-section">
          <div className="section-heading">
            <h2>Standortstatus</h2>
            <span>{persistedBranches.length} {persistedBranches.length === 1 ? "Standort" : "Standorte"}</span>
          </div>
          {focusOnActions && <RecentReadings branches={persistedBranches} />}
          {persistedBranches.length === 0 ? (
            <div className="setup-card cloud-empty">
              <Store size={26} aria-hidden="true" />
              <p>Es sind noch kein Standortn angelegt.</p>
              <Button type="button" variant="gold" disabled={!onEdit} onClick={() => onEdit?.(2)}>
                Standorte erfassen <ArrowRight />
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
                          <span className={focusOnActions ? "status-pill unknown" : "status-pill pending"}>
                            {focusOnActions ? "Noch nicht verfügbar" : "Offen"}
                          </span>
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
                        {expanded === branch.id ? "Schließen" : "Zum Standort"}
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
                        <p>Eine abgeschlossene Monatsmeldung und Verbrauchsprüfung liegen noch nicht vor.</p>
                        {focusOnActions ? <BranchReaders companyId={companySetup.companyId} branchId={branch.id} /> :
                        <Button type="button" variant="link" disabled={!onEdit} onClick={() => onEdit?.(2)}>
                          <Pencil />Standortdaten bearbeiten
                        </Button>}
                      </div>
                    )}
                  </article>
                );
              })}
            </div>
          )}
        </section>
        {!focusOnActions && <footer className="dashboard-footer">
          <div className="setup-top-actions">
            <Button type="button" variant="link" disabled={!onEdit} onClick={() => onEdit?.(2)}><Pencil />Standorte bearbeiten</Button>
          </div>
          <div className="demo-note"><Info size={15} />Zentral für {companySetup.companyName} gespeichert</div>
        </footer>}
  </>;
}
