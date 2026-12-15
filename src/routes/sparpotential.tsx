import { PeriodDropdowns } from "@/components/period-dropdowns";
import { MaterialSavings } from "@/components/material-savings";
import { SavingsMeasurePanel } from "@/components/savings-measure-panel";
import { StockAdvicePanel } from "@/components/stock-advice-panel";
import { CompanySignature } from "@/components/company-signature";
import { SignOutButton } from "@/components/sign-out-button";
import { createFileRoute, redirect } from "@tanstack/react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { flushSync } from "react-dom";
import { useEffect, useMemo, useState } from "react";
import { AppShell } from "@/components/app-shell";
import { Button } from "@/components/ui/button";
import { checkAccountAccess } from "@/lib/account-auth";
import { savingsDay } from "@/lib/savings";
import { isMeterMetric } from "@/lib/meter-savings";
import { firstHistoryMonth } from "@/lib/history-window";
import { listenForReadingChanges } from "@/lib/reading-changes";
import { monthDay, monthOptions } from "@/lib/site-comparison";
import { loadComparisonSettings, loadReadingRange } from "@/lib/site-comparison-data";

import { SavingsTotal } from "@/components/savings-total";
import { SavingsMeter } from "@/components/savings-meter";
import { readingDetails } from "@/lib/site-history";
import { peakSavingsDetail, savingsReports } from "@/lib/savings-overview";
import "@/components/savings.css";

export const Route = createFileRoute("/sparpotential")({
  ssr: false,
  head: () => ({ meta: [{ title: "Sparpotential · TheNumbersCheck" }] }),
  beforeLoad: async () => {
    const access = await checkAccountAccess();
    if (access.kind === "admin") throw redirect({ to: "/administrator/unternehmen" });
    if (access.kind !== "company_member") throw redirect({ to: "/anmelden" });
    if (access.role !== "leitung") throw redirect({ to: "/ablesung" });
    return { access };
  },
  component: SavingsPage,
});

function SavingsPage() {
  const { access } = Route.useRouteContext();
  const { userId, companyId, companyName } = access;
  const client = useQueryClient();
  const [today, setToday] = useState(() => savingsDay(new Date()));
  // Re-evaluate the calendar cutoff even if the cached readings did not change.
  useEffect(() => {
    const updateDay = () => setToday(savingsDay(new Date()));
    const timer = window.setInterval(updateDay, 15000);
    document.addEventListener("visibilitychange", updateDay);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", updateDay);
    };
  }, []);
  const current = today.slice(0, 7);
  const [range, setRange] = useState<[string, string] | null>(null);
  const [month, setMonth] = useState("");
  const [selected, setSelected] = useState("");
  const [id, setId] = useState("");
  const settings = useQuery({
    queryKey: ["comparison-settings", userId, companyId],
    queryFn: () => loadComparisonSettings(companyId, companyName),
    refetchInterval: 60000,
  });
  const data = settings.data;
  const activeMaterials = data?.readingPlan?.materials ?? [];
  const floor = firstHistoryMonth(current);
  const first = data?.earliest && data.earliest < current ? data.earliest : current;
  const earliest = first < floor ? floor : first;
  const options = monthOptions(current, earliest);
  const selectedRange = range && range[1] >= earliest && range[1] <= current ? range : null;
  const [requestedFrom, to] = selectedRange ?? [
    options[Math.min(3, options.length - 1)]!.id,
    current,
  ];
  const from = requestedFrom < earliest ? earliest : requestedFrom;
  const openingMonth = monthDay(floor, -1, 1).slice(0, 7);
  const baseline = monthDay(from, -5, 1).slice(0, 7);
  const start = baseline < openingMonth ? openingMonth : baseline;
  const query = useQuery({
    queryKey: ["savings-range", userId, companyId, from, to, start],
    queryFn: ({ signal }) => loadReadingRange(companyId, start, to, signal),
    enabled: !!data?.sites.length,
    refetchInterval: 60000,
  });
  useEffect(
    () =>
      listenForReadingChanges(() => {
        void client.invalidateQueries({ queryKey: ["savings-range", userId, companyId] });
        void client.invalidateQueries({ queryKey: ["stock-advice", companyId] });
      }),
    [client, userId, companyId],
  );
  const reports = useMemo(
    () =>
      data && query.data
        ? savingsReports(
            data,
            query.data,
            monthOptions(to, from)
              .map((o) => o.id)
              .reverse(),
            today,
          )
        : [],
    [data, query.data, from, to, today],
  );
  const peak = useMemo(() => peakSavingsDetail(reports), [reports]);
  const [requestedYear, requestedMonth] = month.split("-");
  const available = reports.some(
    ({ month: id }) =>
      (requestedYear === "all" || id.startsWith(requestedYear + "-")) &&
      (requestedMonth === "all" || id.slice(5) === requestedMonth),
  );
  const [pickedYear, pickedMonth] = (available ? month : peak?.month || "").split("-");
  const matchingReports = reports.filter(r =>
    (pickedYear === "all" || r.month.slice(0, 4) === pickedYear) &&
    (pickedMonth === "all" || r.month.slice(5) === pickedMonth)
  );
  const report =
    matchingReports.at(-1) ??
    reports.filter((r) => r.month < current && r.total !== null).at(-1) ??
    reports.at(-1);
  const metric = data?.metrics.find((m) => m.id === (id || peak?.metricId || "strom")) ?? data?.metrics[0];
  const site = data?.sites.find((s) => s.id === selected) ?? data?.sites[0];
  const details = useMemo(
    () =>
      data && metric && query.data && (metric.id === "strom" || metric.id === "wasser")
        ? readingDetails(
            data.sites,
            query.data.filter(
              (r) => r.reading_type === metric.id && savingsDay(new Date(r.recorded_at)) <= today,
            ),
            metric,
            false,
          )
        : null,
    [data, query.data, metric, today],
  );
  const material = report?.materials.find((m) => m.metric.id === metric?.id);
  return (
    <AppShell>
      <header className="dashboard-header sp-header">
        <div className="page-heading">
          <h1>Sparpotential</h1>
          <CompanySignature name={companyName} />
        </div>
        <SignOutButton />
      </header>
      <div className="sp-page">
        {settings.isError || query.isError ? (
          <div role="alert">
            Vergleichsdaten konnten nicht geladen werden.{" "}
            <Button onClick={() => (settings.isError ? settings.refetch() : query.refetch())}>
              Erneut versuchen
            </Button>
          </div>
        ) : data && !site ? (
          <p>Bitte zuerst Standorte anlegen.</p>
        ) : !data || !report || !site || !metric ? (
          <p role="status">Ablesungen werden verglichen …</p>
        ) : (
          <>
            <SavingsTotal
              reports={reports}
              options={options}
              onRange={(a, b) => {
                setRange([a, b]);
                setId("");
                setMonth("");
              }}
              onMonth={(value, meter) => {
                if (meter) {
                  flushSync(() => {
                    setMonth(value);
                    setId(meter);
                  });
                  const total = document.getElementById("sp-meter-total-" + value);
                  total?.focus({ preventScroll: true });
                  total?.scrollIntoView({ block: "center" });
                  return;
                }
                setMonth(value);
                document.getElementById("sp-detail")?.scrollIntoView({ block: "start" });
              }}
            />
            <div className="sp-filter">
              <h2 id="sp-detail">Details nach Bereich und Standort</h2>
              <div className="sp-tabs">
                {["strom", "wasser"].map((t) => (
                  <button
                    type="button"
                    key={t}
                    aria-pressed={metric.id === t}
                    onClick={() => setId(t)}
                  >
                    {t === "strom" ? "Strom" : "Wasser"}
                  </button>
                ))}
                {report.materials.length > 0 && (
                  <select
                    aria-label="Betriebsmittel"
                    className={material ? "active" : ""}
                    value={material ? metric.id : ""}
                    onChange={(event) => setId(event.target.value)}
                  >
                    <option disabled hidden value="">
                      Betriebsmittel
                    </option>
                    {report.materials.map((m) => (
                      <option key={m.metric.id} value={m.metric.id}>
                        Betriebsmittel · {m.metric.label}
                      </option>
                    ))}
                  </select>
                )}
              </div>
              <PeriodDropdowns periods={reports.map(r => r.month)} allowAll month={pickedMonth || report.month.slice(5)}
                year={pickedYear || report.month.slice(0, 4)} onChange={(m, y) => setMonth(y + "-" + m)} />
              <select
                aria-label="Standort"
                value={site.id}
                onChange={(e) => setSelected(e.target.value)}
              >
                {data.sites.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>
            </div>
            {(matchingReports.length ? matchingReports : [report]).map(period => {
              const item = period.materials.find(m => m.metric.id === metric.id);
              return item ? (
                <MaterialSavings
                  key={period.month}
                  report={item}
                  siteId={site.id}
                  month={period.month}
                  active={activeMaterials.some((entry) => entry.id === item.metric.id)}
                />
              ) : (
                <SavingsMeter
                  key={period.month}
                  report={metric.id === "wasser" ? period.wasser : period.strom}
                  siteId={site.id}
                  month={period.month}
                  details={details?.get(site.id) ?? []}
                />
              );
            })}
          </>
        )}
        {data && (
          <div hidden={!material && data.metrics.length > 2} className="sp-list">
            <h2>Einkauf und Lager · Alle Artikel und Standorte</h2>
            <StockAdvicePanel companyId={companyId} metrics={activeMaterials} />
            <SavingsMeasurePanel
              company={companyId}
              key={companyId}
              articles={data.metrics
                .filter((item) => !isMeterMetric(item))
                .map((item) => item.label)}
              activeArticles={activeMaterials.map((item) => item.label)}
            />
          </div>
        )}
      </div>
    </AppShell>
  );
}
