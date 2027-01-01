import { CleaningSavings } from "@/components/cleaning-savings";
import { Warehouse } from "lucide-react";
import { SavingsDisclosure } from "@/components/savings-disclosure";
import { recordsAtSite } from "@/lib/cleaning-sites";
import { saveTariffDistrict } from "@/lib/tariff-district-data";
import { ElectricityOffer } from "@/components/electricity-offer";
import { PeriodDropdowns } from "@/components/period-dropdowns";
import { StaffCapacityPanel } from "@/components/staff-capacity-panel";
import { MaterialSavings } from "@/components/material-savings";
import { SavingsMeasurePanel } from "@/components/savings-measure-panel";
import { StockAdvicePanel } from "@/components/stock-advice-panel";
import { CompanySignature } from "@/components/company-signature";
import { SignOutButton } from "@/components/sign-out-button";
import { createFileRoute, redirect } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { flushSync } from "react-dom";
import { useMemo, useState } from "react";
import { useAdminCompanyView, type CompanyScope } from "@/components/admin-company-view";
import { AppShell } from "@/components/app-shell";
import { Button } from "@/components/ui/button";
import { checkAccountAccess } from "@/lib/account-auth";
import { savingsDay } from "@/lib/savings";
import { isMeterMetric } from "@/lib/meter-savings";
import { firstHistoryMonth } from "@/lib/history-window";
import { useBerlinDay } from "@/hooks/use-history-month";
import { readingsForMonth, settingsForMonth } from "@/lib/month-archive";
import { useReadingRefresh } from "@/hooks/use-reading-refresh";
import { monthDay, monthName, monthOptions } from "@/lib/site-comparison";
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
  return <SavingsView access={access} />;
}

export function SavingsView({ access }: { access: CompanyScope }) {
  const { userId, companyId, companyName } = access;
  const admin = useAdminCompanyView();
  useReadingRefresh(userId, companyId);
  const today = useBerlinDay();
  const current = today.slice(0, 7);
  const [range, setRange] = useState<[string, string] | null>(null);
  const [month, setMonth] = useState("");
  const [selected, setSelected] = useState("");
  const [id, setId] = useState("");
  const settings = useQuery({
    queryKey: ["comparison-settings", userId, companyId, current],
    queryFn: (context) => loadComparisonSettings(companyId, companyName, context),
    refetchInterval: 15_000,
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
    enabled: !data?.cleaning && (!!data?.sites.length || !!data?.earliest),
    refetchInterval: 15_000,
  });
  const currentElectricity = useMemo(
    () => to === current && !query.isError
      ? query.data?.filter((point) => point.reading_type === "strom")
      : undefined,
    [to, current, query.data, query.isError],
  );
  const reports = useMemo(
    () =>
      data && !data.cleaning && query.data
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
  const periods = useMemo(() => {
    const matches = reports.filter(
      (r) =>
        (pickedYear === "all" || r.month.slice(0, 4) === pickedYear) &&
        (pickedMonth === "all" || r.month.slice(5) === pickedMonth),
    );
    if (matches.length) return matches;
    const fallback =
      reports.filter((r) => r.month < current && r.total !== null).at(-1) ?? reports.at(-1);
    return fallback ? [fallback] : [];
  }, [reports, pickedYear, pickedMonth, current]);
  const report = periods.at(-1);
  // A location or article can exist in only part of the selected range.
  // Build selectors from the reports themselves, including retired items.
  const meters = (["strom", "wasser"] as const).filter((key) =>
    periods.some((p) => p[key].rows.length),
  );
  const materials = new Map(
    periods.flatMap((p) => p.materials.map(({ metric }) => [metric.id, metric] as const)),
  );
  const preferred = id || peak?.metricId || "";
  const requestedMetric =
    materials.has(preferred) || meters.some((m) => m === preferred)
      ? preferred
      : (meters[0] ?? materials.keys().next().value ?? "");
  const material = materials.get(requestedMetric);
  const metricId = material?.id ?? (requestedMetric === "wasser" ? "wasser" : "strom");
  const sites = new Map(
    periods.flatMap((p) => {
      const rows = material
        ? p.materials.find((m) => m.metric.id === metricId)?.rows
        : p[metricId === "wasser" ? "wasser" : "strom"].rows;
      return (rows ?? []).map(({ site }) => [site.id, site] as const);
    }),
  );
  const electricitySites = data?.sites.filter((s) => recordsAtSite(s, "strom")) ?? [];
  const site = sites.get(selected) ?? sites.values().next().value;
  const details = useMemo(() => {
    if (!data || !query.data || !site || (metricId !== "strom" && metricId !== "wasser"))
      return null;
    const readings = query.data;
    return new Map(
      periods.map((period) => {
        const { sites } = settingsForMonth(data, period.month);
        const points = readingsForMonth(data, period.month, readings).filter(
          (r) => r.reading_type === metricId && savingsDay(new Date(r.recorded_at)) <= today,
        );
        const entries = readingDetails(sites, points, period[metricId].metric, false);
        return [period.month, entries.get(site.id) ?? []] as const;
      }),
    );
  }, [data, query.data, periods, metricId, site, today]);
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
        {data?.cleaning ? (
          <CleaningSavings
            key={userId + ":" + companyId}
            settings={data}
            company={companyId}
            user={userId}
            current={current}
            canReadJobs={!admin || (admin.canReadJobs === true && admin.companyId === companyId)}
            readOnly={!!admin}
          />
        ) : settings.isError || query.isError ? (
          <div role="alert">
            Vergleichsdaten konnten nicht geladen werden.{" "}
            <Button onClick={() => (settings.isError ? settings.refetch() : query.refetch())}>
              Erneut versuchen
            </Button>
          </div>
        ) : data && !data.sites.length && !data.earliest ? (
          <p>Bitte zuerst Standorte anlegen.</p>
        ) : !data || !report ? (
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
                flushSync(() => {
                  setMonth(value);
                  if (meter) setId(meter);
                });
                const reportPanel = document.getElementById("sp-report-" + value);
                if (reportPanel instanceof HTMLDetailsElement) reportPanel.open = true;
                if (meter) {
                  const total = document.getElementById("sp-meter-total-" + value);
                  total?.focus({ preventScroll: true });
                  total?.scrollIntoView({ block: "center" });
                  return;
                }
                document.getElementById("sp-detail")?.scrollIntoView({ block: "start" });
              }}
            />
            <div className="sp-filter">
              <h2 id="sp-detail">Details nach Bereich und Standort</h2>
              <div className="sp-tabs">
                {meters.map((t) => (
                  <button
                    type="button"
                    key={t}
                    aria-pressed={metricId === t}
                    onClick={() => setId(t)}
                  >
                    {t === "strom" ? "Strom" : "Wasser"}
                  </button>
                ))}
                {materials.size > 0 && (
                  <select
                    aria-label="Betriebsmittel"
                    className={material ? "active" : ""}
                    value={material?.id ?? ""}
                    onChange={(event) => setId(event.target.value)}
                  >
                    <option disabled hidden value="">
                      Betriebsmittel
                    </option>
                    {[...materials.values()].map((m) => (
                      <option key={m.id} value={m.id}>
                        Betriebsmittel · {m.label}
                      </option>
                    ))}
                  </select>
                )}
              </div>
              <PeriodDropdowns
                periods={reports.map((r) => r.month)}
                allowAll
                month={pickedMonth || report.month.slice(5)}
                year={pickedYear || report.month.slice(0, 4)}
                onChange={(m, y) => setMonth(y + "-" + m)}
              />
              <select
                aria-label="Standort"
                value={site?.id ?? ""}
                onChange={(e) => setSelected(e.target.value)}
              >
                {[...sites.values()].map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>
            </div>
            {periods.map((period) => {
              const item = period.materials.find((m) => m.metric.id === metricId);
              if (
                !site ||
                !(item?.rows ?? period[metricId === "wasser" ? "wasser" : "strom"].rows).some(
                  (row) => row.site.id === site.id,
                ) ||
                (material && !item)
              )
                return (
                  <p key={period.month}>
                    {monthName(period.month)} · Für diese Auswahl liegen keine Daten vor.
                  </p>
                );
              const plan = settingsForMonth(data, period.month).readingPlan;
              return item ? (
                <MaterialSavings
                  key={period.month}
                  report={item}
                  siteId={site.id}
                  month={period.month}
                  active={plan.materials.some((entry) => entry.id === item.metric.id)}
                  closed={period.closed}
                />
              ) : (
                <SavingsMeter
                  key={period.month}
                  report={metricId === "wasser" ? period.wasser : period.strom}
                  siteId={site.id}
                  month={period.month}
                  details={details?.get(period.month) ?? []}
                  closed={period.closed}
                />
              );
            })}
          </>
        )}
        {data && electricitySites.length > 0 && (
          <ElectricityOffer
            key={companyId + ":" + userId}
            company={companyId}
            user={userId}
            sites={electricitySites}
            prices={data.prices}
            today={today}
            currentReadings={data.cleaning ? undefined : currentElectricity}
            districts={data.tariffDistricts}
            onSaveDistrict={
              admin
                ? undefined
                : async (site, district, expected) => {
                    try {
                      await saveTariffDistrict(companyId, site, district, expected);
                    } finally {
                      await settings.refetch();
                    }
                  }
            }
          />
        )}
        {data && !data.cleaning && (!admin || (admin.canReadJobs && admin.companyId === companyId)) && (
          <StaffCapacityPanel
            key={userId + ":" + companyId}
            company={companyId}
            user={userId}
            current={current}
            readOnly={!!admin}
          />
        )}
        {/* Keep drafts mounted while the next Berlin month's settings load. */}
        <SavingsDisclosure
          title="Einkauf und Lager · Aktuelle Hinweise für alle Standorte"
          icon={Warehouse}
          hidden={!data?.sites.length}
        >
          <div className="sp-list">
            {data && data.sites.length > 0 && (
              <StockAdvicePanel companyId={companyId} settings={data} />
            )}
            <SavingsMeasurePanel
              company={companyId}
              userId={userId}
              key={`${companyId}:${userId}`}
              activeUnits={activeMaterials.map((item) => item.unit)}
              articles={(data?.metrics ?? [])
                .filter((item) => !isMeterMetric(item))
                .map((item) => item.label)}
              activeArticles={activeMaterials.map((item) => item.label)}
            />
          </div>
        </SavingsDisclosure>
      </div>
    </AppShell>
  );
}
