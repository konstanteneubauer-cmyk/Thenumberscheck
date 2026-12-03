import { CompanySignature } from "@/components/company-signature";
import { listenForReadingChanges } from "@/lib/reading-changes";
import { useEffect, useState } from "react";
import { useQueries, useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute, Link, redirect } from "@tanstack/react-router";
import { ChevronDown } from "lucide-react";
import { AppShell } from "@/components/app-shell";
import { SignOutButton } from "@/components/sign-out-button";
import { Button } from "@/components/ui/button";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { checkAccountAccess } from "@/lib/account-auth";
import { savingsDay } from "@/lib/savings";
import {
  materialDifference,
  monthDay,
  monthName,
  monthOptions,
  type ComparisonMetric,
  type ComparisonSite,
  type Measured,
  type Sample,
} from "@/lib/site-comparison";
import {
  historyMonths,
  meterMonth,
  observedMean,
  readingDetails,
  stockMonth,
} from "@/lib/site-history";
import { loadComparisonSettings, loadComparisonReadings } from "@/lib/site-comparison-data";

export const Route = createFileRoute("/uebersichten")({
  ssr: false,
  head: () => ({
    meta: [
      { title: "Standortvergleich · TheNumbersCheck" },
      { name: "robots", content: "noindex" },
    ],
  }),
  beforeLoad: async () => {
    const access = await checkAccountAccess();
    if (access.kind === "admin") throw redirect({ to: "/administrator/unternehmen" });
    if (access.kind !== "company_member") throw redirect({ to: "/anmelden" });
    if (access.role !== "leitung") throw redirect({ to: "/ablesung" });
    return { access };
  },
  component: Standortvergleich,
});

const number = new Intl.NumberFormat("de-DE", { maximumFractionDigits: 2 });
const readingNumber = new Intl.NumberFormat("de-DE", { maximumFractionDigits: 12 });
const percent = new Intl.NumberFormat("de-DE", {
  style: "percent",
  maximumFractionDigits: 1,
  signDisplay: "exceptZero",
});
const readingDate = new Intl.DateTimeFormat("de-DE", {
  dateStyle: "medium",
  timeZone: "Europe/Berlin",
});
const readingTime = new Intl.DateTimeFormat("de-DE", {
  timeStyle: "short",
  timeZone: "Europe/Berlin",
});
const readingDayMonth = new Intl.DateTimeFormat("de-DE", {
  day: "2-digit",
  month: "2-digit",
  timeZone: "Europe/Berlin",
});
function measuredDates({ first, last, from, to }: Measured) {
  const start = new Date(first.recorded_at);
  const end = new Date(last.recorded_at);
  return from === to
    ? readingDayMonth.format(start) +
        ", " +
        readingTime.format(start) +
        "–" +
        readingTime.format(end)
    : readingDayMonth.format(start) + "–" + readingDayMonth.format(end);
}
const valueWithUnit = (n: number, unit: string) => number.format(n) + " " + unit;
const refreshMs = 15_000;
const highUsageHint = "hoher Verbrauch, bitte prüfen";

function Choice({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: string;
  options: { id: string; label: string }[];
  onChange: (value: string) => void;
}) {
  return (
    <Select value={value} onValueChange={onChange}>
      <SelectTrigger aria-label={label} className="branch-select-trigger">
        <SelectValue />
      </SelectTrigger>
      <SelectContent align="start" className="branch-select-menu">
        {options.map((option) => (
          <SelectItem key={option.id} value={option.id}>
            {option.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

function LoadError({ retry }: { retry: () => void }) {
  return (
    <section className="report-panel" role="alert">
      <p>Die Vergleichsdaten konnten nicht geladen werden.</p>
      <Button variant="gold" onClick={retry}>
        Erneut versuchen
      </Button>
    </section>
  );
}

function Standortvergleich() {
  const { access } = Route.useRouteContext();
  const queryClient = useQueryClient();
  useEffect(
    () =>
      listenForReadingChanges(() => {
        void queryClient.invalidateQueries({
          queryKey: ["comparison-readings", access.userId, access.companyId],
        });
      }),
    [queryClient, access.userId, access.companyId],
  );
  const current = savingsDay(new Date()).slice(0, 7);
  const previous = monthDay(current, -1, 1).slice(0, 7);
  const [pickedMonth, setMonth] = useState("");
  const [category, setCategory] = useState<"strom" | "wasser" | "material">("strom");
  const [pickedMaterial, setMaterial] = useState("");
  const scope = [access.userId, access.companyId];
  const settings = useQuery({
    queryKey: ["comparison-settings", ...scope],
    queryFn: () => loadComparisonSettings(access.companyId, access.companyName),
    refetchInterval: 60_000,
  });
  const month = pickedMonth || (settings.data?.earliest === current ? current : previous);
  const earliest = settings.data?.earliest;
  const firstOption = earliest && earliest < previous ? earliest : previous;
  const months = monthOptions(current, firstOption);
  const metrics = settings.data?.metrics ?? [];
  const materials = metrics.filter((m) => m.id !== "strom" && m.id !== "wasser");
  const isStock = category === "material";
  const metric = isStock
    ? (materials.find((m) => m.id === pickedMaterial) ?? materials[0])
    : metrics.find((m) => m.id === category);
  const visibleMonths = historyMonths(month);
  const sites = settings.data?.sites ?? [];
  const readings = useQueries({
    queries: visibleMonths.map((period) => ({
      queryKey: ["comparison-readings", ...scope, period, metric?.id],
      queryFn: ({ signal }: { signal: AbortSignal }) =>
        loadComparisonReadings(access.companyId, period, metric!.id, signal),
      enabled: !!metric && sites.length > 0 && !!earliest && period >= earliest,
      refetchInterval: refreshMs,
      refetchOnWindowFocus: "always" as const,
      refetchOnReconnect: "always" as const,
    })),
  });
  const active = readings.filter((_, i) => earliest && visibleMonths[i]! >= earliest);
  return (
    <AppShell>
      <header className="dashboard-header">
        <div className="page-heading">
          <h1>Standortvergleich</h1>
          <CompanySignature name={access.companyName} />
        </div>
        <SignOutButton />
      </header>
      {settings.isError ? (
        <LoadError retry={() => void settings.refetch()} />
      ) : !settings.data ? (
        <p role="status">Standorte werden geladen …</p>
      ) : !sites.length ? (
        <section className="report-panel">
          <h2>Ersten Standort anlegen</h2>
          <Button variant="gold" asChild>
            <Link to="/filialen">Standorte verwalten</Link>
          </Button>
        </section>
      ) : (
        <>
          <div className="comparison-filters">
            <div className="site-history-tabs" role="group" aria-label="Kennzahl">
              {(
                [
                  ["strom", "Strom"],
                  ["wasser", "Wasser"],
                  ["material", "Betriebsmittel"],
                ] as const
              ).map(([id, label]) => (
                <button
                  key={id}
                  type="button"
                  aria-pressed={category === id}
                  onClick={() => setCategory(id)}
                >
                  {label}
                </button>
              ))}
            </div>
            <Choice label="Vergleichsmonat" value={month} options={months} onChange={setMonth} />
            {isStock && metric && (
              <Choice
                label="Betriebsmittel"
                value={metric.id}
                options={materials}
                onChange={setMaterial}
              />
            )}
          </div>
          {!metric ? (
            <p>Keine Betriebsmittel hinterlegt.</p>
          ) : active.some((query) => query.isError) ? (
            <LoadError retry={() => active.forEach((query) => void query.refetch())} />
          ) : active.some((query) => query.isPending) ? (
            <p role="status">Ablesungen werden verglichen …</p>
          ) : (
            <HistoryGrid
              key={access.companyId + ":" + metric.id}
              sites={sites}
              metric={metric}
              isStock={isStock}
              periods={visibleMonths}
              samples={readings.map((query) => query.data ?? [])}
            />
          )}
        </>
      )}
    </AppShell>
  );
}

const monthShort = new Intl.DateTimeFormat("de-DE", { month: "short", timeZone: "UTC" });
const shortMonth = (month: string) => monthShort.format(new Date(month + "-15T12:00:00Z"));

function HistoryGrid({
  sites,
  metric,
  isStock,
  periods,
  samples,
}: {
  sites: ComparisonSite[];
  metric: ComparisonMetric;
  isStock: boolean;
  periods: string[];
  samples: Sample[][];
}) {
  const meter = isStock
    ? []
    : periods.map((month, i) => meterMonth(sites, samples[i]!, month, metric));
  const stock = isStock
    ? periods.map((month, i) => stockMonth(samples[i]!, month, metric.unit))
    : [];
  const details = readingDetails(sites, samples.flat(), metric, isStock);
  const lastPeriod = periods.at(-1)!;
  const closingDay = monthDay(lastPeriod, 1, 1);
  const isWater = metric.id === "wasser";
  const unit = isWater ? "m³" : metric.unit;
  const scale = isWater ? 1000 : 1;
  const columnTitle = isStock
    ? "Gezählter Bestand"
    : `Abweichung zum Filialschnitt · ${metric.label} pro ${metric.basis.label}`;
  return (
    <section className="site-history" aria-label="Standortverlauf">
      <div className="site-history-head">
        <h2>{columnTitle}</h2>
        <span>
          {monthName(periods[0]!)} bis {monthName(periods.at(-1)!)}
        </span>
      </div>
      {sites.map((site) => {
        const rows = periods.map((_, i) => meter[i]?.get(site.id));
        const counts = periods.map((_, i) => stock[i]?.get(site.id));
        const values = periods.map((_, i) =>
          isStock
            ? (counts[i]?.value ?? null)
            : rows[i]?.measured
              ? rows[i]!.measured!.amount / scale
              : null,
        );
        const mean = observedMean(values);
        const meanLabel = isStock ? "Ø Monatsbestand" : "Ø je Messzeitraum";
        const siteDetails = details.get(site.id) ?? [];
        // Preserve the boundary row in its own table for the reading-to-reading warning.
        const readingPeriods =
          !isStock && siteDetails.some(({ day }) => day === closingDay)
            ? [...periods, closingDay.slice(0, 7)]
            : periods;
        return (
          <details className="site-history-card" key={site.id} aria-label={site.name}>
            <summary>
              <span className="site-history-name">
                <strong>{site.name}</strong>
                <span>
                  {meanLabel}: {mean.value === null ? "–" : valueWithUnit(mean.value, unit)}
                </span>
                {mean.count > 0 && mean.count < periods.length && (
                  <small>
                    {mean.count} von {periods.length} Monaten
                  </small>
                )}
              </span>
              <span className="site-history-months">
                {periods.map((month, i) => {
                  const value = isStock ? values[i] : rows[i]?.difference;
                  const flagged = !isStock && value != null && value >= materialDifference - 1e-12;
                  return (
                    <span key={month}>
                      <span title={monthName(month)}>{shortMonth(month)}</span>
                      <strong
                        className={flagged ? "is-high" : ""}
                        aria-label={value == null ? "Nicht vergleichbar" : undefined}
                      >
                        {value == null
                          ? "–"
                          : isStock
                            ? valueWithUnit(value, unit)
                            : percent.format(value)}
                      </strong>
                    </span>
                  );
                })}
              </span>
              <span className="site-history-toggle">
                <span className="when-closed">Verlauf öffnen</span>
                <span className="when-open">Verlauf schließen</span>
                <ChevronDown size={16} aria-hidden="true" />
              </span>
            </summary>
            <div className="site-history-body">
              <dl className="site-history-values">
                {periods.map((month, i) => {
                  const measured = rows[i]?.measured;
                  const calculation = measured
                    ? `${readingNumber.format(measured.last.value)} ${unit} − ${readingNumber.format(measured.first.value)} ${unit} = ${readingNumber.format(measured.amount / scale)} ${unit}`
                    : undefined;
                  return (
                    <div key={month} title={calculation}>
                      <dt>
                        <strong>{monthName(month)}</strong>
                      </dt>
                      <dd>
                        {values[i] == null
                          ? isStock
                            ? "Keine Monatsdaten"
                            : "Kein Messzeitraum"
                          : valueWithUnit(values[i]!, unit)}
                        {measured && <small className="block">{measuredDates(measured)}</small>}
                        {calculation && <span className="sr-only">Rechenweg: {calculation}</span>}
                      </dd>
                    </div>
                  );
                })}
              </dl>
              <details className="site-history-method">
                <summary>{isStock ? "Bestandsablesungen" : "Ablesungen & Rechenweg"}</summary>
                {mean.value !== null && (
                  <p className="mt-2">
                    {meanLabel}: (
                    {values
                      .filter((value) => value !== null)
                      .map((value) => number.format(value!))
                      .join(" + ")}
                    ) ÷ {mean.count} = {valueWithUnit(mean.value, unit)}
                  </p>
                )}
                <div className="site-history-tables">
                  {readingPeriods.map((month) => {
                    const entries = siteDetails.filter(
                      ({ day }) =>
                        day.slice(0, 7) === month && (month <= lastPeriod || day === closingDay),
                    );
                    return (
                      <div className="site-history-scroll" key={month}>
                        <table className="site-history-table">
                          <caption>{monthName(month)}</caption>
                          <thead>
                            <tr>
                              <th scope="col">
                                <span className="site-history-cell">Datum</span>
                              </th>
                              <th scope="col">
                                <span className="site-history-cell">Uhrzeit</span>
                              </th>
                              <th scope="col">
                                <span className="site-history-cell">
                                  {isStock ? "Bestand" : "Stand"}
                                </span>
                              </th>
                              <th scope="col">
                                <span className="site-history-cell">Einheit</span>
                              </th>
                              {!isStock && (
                                <>
                                  <th scope="col">
                                    <span className="site-history-cell">
                                      Verbrauch zur letzten Ablesung
                                    </span>
                                  </th>
                                  <th scope="col" title="Für denselben Ablesezeitraum">
                                    <span className="site-history-cell">Filialschnitt</span>
                                  </th>
                                </>
                              )}
                            </tr>
                          </thead>
                          <tbody>
                            {entries.length === 0 && (
                              <tr>
                                <td colSpan={isStock ? 4 : 6}>Keine Ablesungen</td>
                              </tr>
                            )}
                            {entries.map(({ entry, amount, reference, highUsageDays }) => {
                              const date = new Date(entry.recorded_at);
                              return (
                                <tr
                                  key={entry.id}
                                  className={
                                    highUsageDays !== null ? "site-history-high-usage" : undefined
                                  }
                                  title={highUsageDays !== null ? highUsageHint : undefined}
                                >
                                  <td>
                                    <span className="site-history-cell">
                                      {readingDate.format(date)}
                                      {highUsageDays !== null && (
                                        <>
                                          <small className="site-history-gap">
                                            {highUsageDays} {highUsageDays === 1 ? "Tag" : "Tage"}
                                          </small>
                                          <span className="sr-only">{highUsageHint}</span>
                                        </>
                                      )}
                                    </span>
                                  </td>
                                  <td>
                                    <span className="site-history-cell">
                                      {readingTime.format(date)}
                                    </span>
                                  </td>
                                  <td>
                                    <span className="site-history-cell">
                                      {number.format(entry.value)}
                                    </span>
                                  </td>
                                  <td>
                                    <span className="site-history-cell">{entry.unit}</span>
                                  </td>
                                  {!isStock && (
                                    <>
                                      <td
                                        className={
                                          highUsageDays !== null
                                            ? "site-history-high-amount"
                                            : undefined
                                        }
                                      >
                                        <span className="site-history-cell">
                                          {amount === null ? "–" : valueWithUnit(amount, unit)}
                                        </span>
                                      </td>
                                      <td>
                                        <span className="site-history-cell">
                                          {reference === null
                                            ? "–"
                                            : valueWithUnit(
                                                reference,
                                                unit + "/" + metric.basis.label,
                                              )}
                                        </span>
                                      </td>
                                    </>
                                  )}
                                </tr>
                              );
                            })}
                          </tbody>
                        </table>
                      </div>
                    );
                  })}
                </div>
              </details>
            </div>
          </details>
        );
      })}
    </section>
  );
}
