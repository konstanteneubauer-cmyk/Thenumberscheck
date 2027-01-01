import { CompanyLink, useAdminCompanyView } from "./admin-company-view";
import { cleaningIndustry } from "@/lib/cleaning-sites";
import { useState } from "react";
import { ReadingChangeListener } from "./recent-readings";
import { Building2, MapPin, FileCheck2, Hourglass, TriangleAlert, CircleCheck, CalendarDays, Megaphone, Info, Store, ArrowRight, ChevronDown, Pencil } from "lucide-react";
import { Button } from "@/components/ui/button";
import { denominatorsFor } from "@/lib/setup";
import type { CompanySetupState } from "@/lib/company-setup";

/** Admin data includes a row count, but no complete weekly or monthly assessments. */
export function getCompanyDashboardSummary(state: CompanySetupState) {
  const total = state.branches.filter(branch => branch.persisted).length;
  return { total, missing: null, flagged: null };
}

export function CompanyDashboard({ state: companySetup, onEdit, priorities, readingTotal, focusOnActions = false }: {
  state: CompanySetupState;
  onEdit?: (step: 2 | 3) => void;
  priorities?: React.ReactNode;
  readingTotal?: number;
  focusOnActions?: boolean;
}) {
  const adminView = useAdminCompanyView();
  const [expanded, setExpanded] = useState<string | null>(null);
  const persistedBranches = companySetup.branches.filter(branch => branch.persisted);
  const emptySites = (
    <div className="setup-card cloud-empty">
      <Store size={26} aria-hidden="true" />
      <p>Es sind noch keine Standorte angelegt.</p>
      <Button type="button" variant="gold" disabled={!onEdit} onClick={() => onEdit?.(2)}>
        Standorte erfassen <ArrowRight />
      </Button>
    </div>
  );

  if (focusOnActions) {
    const ownPremises = persistedBranches.filter(branch => branch.cleaningSite?.kind === "warehouse").length;
    const customers = persistedBranches.length - ownPremises;
    const sitesWithoutArea = persistedBranches.filter(branch => {
      if (companySetup.industry === cleaningIndustry && !branch.cleaningSite?.strom && !branch.cleaningSite?.wasser) return false;
      const area = Number(branch.area.replace(",", "."));
      return !Number.isFinite(area) || area <= 0;
    });

    return (
      <>
        {persistedBranches.length > 0 && <ReadingChangeListener branches={persistedBranches} />}
        {priorities}
        {companySetup.industry === cleaningIndustry && persistedBranches.length > 0 && (
          <section className="report-panel">
            <h2>Einsatzorte, Lager und Büros</h2>
            <p>
              {customers} {customers === 1 ? "Einsatzort" : "Einsatzorte"} · {ownPremises}{" "}
              {ownPremises === 1 ? "eigener Standort (Lager/Büro)" : "eigene Standorte (Lager/Büro)"}
            </p>
            {(!adminView || adminView.canReadJobs) && (
              <Button asChild variant="gold">
                <CompanyLink to="/einsaetze">Einsätze öffnen</CompanyLink>
              </Button>
            )}
          </section>
        )}
        {persistedBranches.length === 0 && emptySites}
        {sitesWithoutArea.length > 0 && onEdit && (
          <section className="report-panel" aria-labelledby="company-today-heading">
            <h2 id="company-today-heading"><Megaphone aria-hidden="true" size={23} />Heute wichtig</h2>
            <div className="flex flex-wrap items-center gap-3">
              <p>{sitesWithoutArea.length === 1
                ? `Für ${sitesWithoutArea[0]?.name} fehlt die Fläche für den Verbrauchsvergleich.`
                : `Für ${sitesWithoutArea.length} Standorte fehlt die Fläche für den Verbrauchsvergleich.`}</p>
              <Button type="button" variant="gold" onClick={() => onEdit(2)}>
                Fläche ergänzen <ArrowRight />
              </Button>
            </div>
          </section>
        )}
      </>
    );
  }

  const summary = getCompanyDashboardSummary(companySetup);
  const cloudDenominators = denominatorsFor(companySetup.industry, companySetup.otherCapacityLabel);
  const cloudStats = [
    { title: "Standorte gesamt", value: summary.total, icon: MapPin, decoration: Building2, tone: "gold" },
    { title: "Gespeicherte Messwerte", value: readingTotal, icon: FileCheck2, decoration: CircleCheck, tone: "blue" },
    { title: "Fehlende Meldungen", value: summary.missing, icon: Hourglass, decoration: Hourglass, tone: "gold" },
    { title: "Auffällige Standorte", value: summary.flagged, icon: TriangleAlert, decoration: TriangleAlert, tone: "red" },
  ];

  return (
    <>
      <div className="period-row">
        <span className="prototype-label">
          <span />
          {companySetup.industry ? `${companySetup.industry} · ${companySetup.companyName}` : companySetup.companyName}
        </span>
        <div className="period-display">
          <CalendarDays size={15} />
          Adminansicht · Alle gespeicherten Werte
        </div>
      </div>
      <section className="stat-grid" aria-label="Übersicht">
        {cloudStats.map((stat) => (
          <div key={stat.title} className={"stat-card tone-" + stat.tone}>
            <stat.icon className="stat-icon" />
            <div>
              <h2>{stat.title}</h2>
              <strong>{stat.value?.toLocaleString("de-DE") ?? "–"}</strong>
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
            Die Adminansicht zeigt die Anzahl gespeicherter Messwerte. Fehlende Meldungen und Auffälligkeiten werden hier nicht ausgewertet.
          </span>
        </div>
      </section>
      <section className="branch-section">
        <div className="section-heading">
          <h2>Standortstatus</h2>
          <span>{persistedBranches.length} {persistedBranches.length === 1 ? "Standort" : "Standorte"}</span>
        </div>
        {persistedBranches.length === 0 ? (
          emptySites
        ) : (
          <div className="branch-list">
            {persistedBranches.map((branch) => {
              const areaNum = Number(branch.area.replace(",", "."));
              const numbers = cloudDenominators
                .filter((d) => d.key === "staff" || !d.optional || !!branch.counts[d.key])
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
                        <span className="status-pill unknown">Nicht ausgewertet</span>
                      </div>
                    </div>
                    <div className="branch-review">
                      <span className="status-label">Verbrauchsprüfung</span>
                      <span className="status-pill unknown"><Hourglass />Nicht ausgewertet</span>
                    </div>
                    <Button
                      variant="branch"
                      aria-expanded={expanded === branch.id}
                      onClick={() => setExpanded(expanded === branch.id ? null : branch.id)}
                    >
                      {expanded === branch.id ? "Schließen" : "Details"}
                      {expanded === branch.id && <ChevronDown />}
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

                      <Button type="button" variant="link" disabled={!onEdit} onClick={() => onEdit?.(2)}>
                        <Pencil />Standortdaten bearbeiten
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
          <Button type="button" variant="link" disabled={!onEdit} onClick={() => onEdit?.(2)}><Pencil />Standorte bearbeiten</Button>
        </div>
        <div className="demo-note"><Info size={15} />Zentral für {companySetup.companyName} gespeichert</div>
      </footer>
    </>
  );
}
