import { loadComparisonReadings } from "@/lib/site-comparison-data";
import { compareSites, monthDay, monthName } from "@/lib/site-comparison";
import { savingsDay, savingsMonthWindow } from "@/lib/savings";
import { RecentReadings } from "./recent-readings";
import { useQuery } from "@tanstack/react-query";
import { loadTeamWorkspace } from "@/lib/team-access";
import { useEffect, useState } from "react";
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
  return <div aria-live="polite" className="md:ms-[clamp(2rem,8vw,9rem)]">
    <span>Ableser</span>
    <strong>{team.isError ? "Ableser konnten nicht geladen werden." : team.isPending ? "Wird geladen …"
      : names.length ? names.map(reader => reader.name).join(", ") : "Keine Ableser zugewiesen"}</strong>
  </div>;
}

type MeterStatus = { count: number; text: string };

function useMonthlyMeters(setup: CompanySetupState, enabled: boolean, month: string) {
  const [snapshot, setSnapshot] = useState<{ key: string; sites: Map<string, MeterStatus[]> | null }>();
  const key = setup.companyId + "/" + month;
  useEffect(() => {
    if (!enabled) return;
    const controller = new AbortController();
    let pending = false;
    async function refresh() {
      if (pending || document.hidden) return;
      pending = true;
      try {
        const { from, to } = savingsMonthWindow(month);
        const metrics = [{id:"strom", label:"Strom", unit:"kWh"}, {id:"wasser", label:"Wasser", unit:"Liter"}];
        const readings = await Promise.all(metrics.map(m => loadComparisonReadings(setup.companyId, month, m.id, controller.signal)));
        const sites = new Map<string, MeterStatus[]>();
        for (const [index, metric] of metrics.entries()) {
          const points = readings[index]!.filter(p => {
            const day = savingsDay(new Date(p.recorded_at));
            return day >= from && day <= to;
          });
          const counts = new Map<string, number>();
          for (const p of points) counts.set(p.branch_id, (counts.get(p.branch_id) ?? 0) + 1);
          const { rows } = compareSites(setup.branches, points, month, {...metric, basis:{key:"area",label:"m²"}});
          for (const row of rows) {
            const value = row.measured;
            const volume = metric.id === "wasser" ? (value?.amount ?? 0) / 1000 : value?.amount;
            const text = value?.whole ? volume!.toLocaleString("de-DE",{maximumFractionDigits:3}) + (metric.id === "wasser" ? " m³" : " kWh")
              : value ? "Grenzablesung fehlt" : row.reason;
            const entries = sites.get(row.site.id) ?? [];
            entries.push({count:counts.get(row.site.id) ?? 0, text:metric.label + ": " + text});
            sites.set(row.site.id, entries);
          }
        }
        if (!controller.signal.aborted) setSnapshot({key,sites});
      } catch {
        if (!controller.signal.aborted) setSnapshot({key,sites:null});
      } finally { pending = false; }
    }
    void refresh();
    const timer = window.setInterval(refresh, 15000);
    document.addEventListener("visibilitychange",refresh);
    return () => { controller.abort(); window.clearInterval(timer); document.removeEventListener("visibilitychange",refresh); };
  },[setup,enabled,month,key]);
  return snapshot?.key === key ? snapshot.sites : undefined;
}

/** Monthly submission/review does not yet exist for centrally stored readings. */
export function getCompanyDashboardSummary(state: CompanySetupState) {
  const total = state.branches.filter(branch => branch.persisted).length;
  return { total, complete: 0, missing: total, flagged: 0 };
}

export function CompanyDashboard({ state: companySetup, onEdit, priorities, focusOnActions = false }: {
  state: CompanySetupState;
  onEdit?: (step: 2 | 3) => void;
  priorities?: React.ReactNode;
  focusOnActions?: boolean;
}) {
  const [expanded, setExpanded] = useState<string | null>(null);
  const month = monthDay(savingsDay(new Date()).slice(0,7), -1, 1).slice(0,7);
  const monthlyMeters = useMonthlyMeters(companySetup, focusOnActions, month);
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
      {priorities}
      {focusOnActions ? ((!priorities || sitesWithoutArea.length > 0) &&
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
            <p className="text-muted-foreground">Die Monatswerte finden Sie im Standortstatus.</p>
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
                const meters = monthlyMeters?.get(branch.id);
                const count = meters?.reduce((sum,m) => sum + m.count, 0) ?? 0;
                const waiting = monthlyMeters === null ? "Abruf fehlgeschlagen" : "Wird geladen …";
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
                          <span className="status-label">{focusOnActions ? "Zählerstände · " + monthName(month) : "Monatsmeldung"}</span>
                          <span className={focusOnActions ? "status-pill unknown" : "status-pill pending"}>
                            {focusOnActions ? (meters ? count + " erfasst" : waiting) : "Offen"}
                          </span>
                        </div>
                      </div>
                      <div className="branch-review">
                        <span className="status-label">{focusOnActions ? "Monatsverbrauch" : "Verbrauchsprüfung"}</span>
                        <span className={focusOnActions ? "text-sm font-semibold" : "status-pill unknown"}>
                          {focusOnActions ? (meters ? meters.map(m => <span className="block" key={m.text}>{m.text}</span>) : waiting) : <><Hourglass />Noch nicht möglich</>}
                        </span>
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
