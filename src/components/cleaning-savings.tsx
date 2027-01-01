import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Warehouse } from "lucide-react";
import { firstHistoryMonth } from "@/lib/history-window";
import { compareSites, monthDay, monthName } from "@/lib/site-comparison";
import { recordsAtSite } from "@/lib/cleaning-sites";
import { readingsForMonth, settingsForMonth } from "@/lib/month-archive";
import { loadComparisonSettings, loadReadingRange } from "@/lib/site-comparison-data";
import type { SavingsReading } from "@/lib/savings-overview";
import { dateLabel, num } from "./savings-ui";
import { JobMonthPicker } from "./jobs/job-month-picker";
import { StaffCapacityPanel } from "./staff-capacity-panel";
import { CleaningOrderSavings } from "./cleaning-order-savings";
import { SavingsDisclosure } from "./savings-disclosure";
import { Button } from "./ui/button";
import "./jobs/overview.css";
import "./cleaning-savings.css";

type Setup = Awaited<ReturnType<typeof loadComparisonSettings>>;

function energyReading(
  settings: Setup,
  month: string,
  id: string,
  kind: "strom" | "wasser",
  live: SavingsReading[],
) {
  const snapshot = settingsForMonth(settings, month);
  const site = snapshot.sites.find((s) => s.id === id);
  const metric = snapshot.metrics.find((m) => m.id === kind);
  if (!site || !metric || !recordsAtSite(site, kind)) return "–";
  const points = readingsForMonth(settings, month, live).filter((r) => r.reading_type === kind);
  const row = compareSites(
    [site],
    points,
    month,
    metric,
    metric.openingSites?.filter((s) => s.id === id) ?? [site],
  ).rows[0];
  const measured = row?.original ?? row?.measured;
  if (!measured) return "Ablesespanne fehlt";
  return (
    <>
      {num(measured.amount / (kind === "wasser" ? 1000 : 1), 3)} {kind === "wasser" ? "m³" : "kWh"}
      <small>
        {dateLabel(measured.from)} – {dateLabel(measured.to)}
      </small>
    </>
  );
}

function CleaningEnergy({
  settings,
  month,
  current,
  company,
  user,
}: {
  settings: Setup;
  month: string;
  current: string;
  company: string;
  user: string;
}) {
  const floor = firstHistoryMonth(current);
  const previous = monthDay(month, -1, 1).slice(0, 7);
  const sites = settingsForMonth(settings, month).sites.filter(
    (site) =>
      (site.cleaningSite ?? settings.sites.find((s) => s.id === site.id)?.cleaningSite)?.kind ===
      "warehouse",
  );
  const meters = sites.flatMap((site) =>
    (["strom", "wasser"] as const)
      .filter((kind) =>
        recordsAtSite(
          site.cleaningSite ? site : (settings.sites.find((s) => s.id === site.id) ?? site),
          kind,
        ),
      )
      .map((kind) => ({ site, kind })),
  );
  const query = useQuery({
    queryKey: ["cleaning-meter-history", user, company, current],
    queryFn: ({ signal }) =>
      loadReadingRange(company, monthDay(current, -1, 1).slice(0, 7), current, signal),
    enabled: month === current && meters.length > 0,
    refetchInterval: 30_000,
  });
  if (!meters.length || month > current) return null;
  return (
    <SavingsDisclosure
      title="Energie im eigenen Lager und Büro"
      icon={Warehouse}
      context={monthName(month)}
    >
      <div className="sp-body">
        {month === current && query.isError ? (
          <p role="alert">
            Ablesungen konnten nicht geladen werden.{" "}
            <Button variant="branch" onClick={() => query.refetch()}>
              Erneut versuchen
            </Button>
          </p>
        ) : month === current && !query.data ? (
          <p role="status">Ablesungen werden geladen …</p>
        ) : (
          <div className="sp-scroll">
            <table className="cs-table">
              <caption className="sr-only">Gemessener Verbrauch am selben Standort</caption>
              <thead>
                <tr>
                  <th>Standort und Zähler</th>
                  <th>{monthName(month)}</th>
                  {previous >= floor && <th>{monthName(previous)}</th>}
                </tr>
              </thead>
              <tbody>
                {meters.map(({ site, kind }) => (
                  <tr key={site.id + kind}>
                    <th scope="row">
                      {site.name}
                      <small>{kind === "strom" ? "Strom" : "Wasser"}</small>
                    </th>
                    <td>{energyReading(settings, month, site.id, kind, query.data ?? [])}</td>
                    {previous >= floor && (
                      <td>{energyReading(settings, previous, site.id, kind, [])}</td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </SavingsDisclosure>
  );
}

export function CleaningSavings({
  settings,
  company,
  user,
  current,
  canReadJobs,
  readOnly,
}: {
  settings: Setup;
  company: string;
  user: string;
  current: string;
  canReadJobs: boolean;
  readOnly: boolean;
}) {
  const [picked, setPicked] = useState("");
  const first = firstHistoryMonth(current);
  const month = picked >= first ? picked : current;
  return (
    <div className="cs-page">
      <div className="cs-toolbar">
        <span>Auswertungsmonat</span>
        <JobMonthPicker first={first} month={month} onChange={setPicked} />
      </div>
      {canReadJobs && (
        <>
          <CleaningOrderSavings company={company} user={user} current={current} month={month} />
          <StaffCapacityPanel
            company={company}
            user={user}
            current={current}
            reportMonth={month}
            readOnly={readOnly}
          />
        </>
      )}
      <CleaningEnergy
        settings={settings}
        month={month}
        current={current}
        company={company}
        user={user}
      />
    </div>
  );
}
