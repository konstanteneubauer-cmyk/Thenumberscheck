import { MaterialSavings } from "@/components/material-savings";
import { SavingsMeasurePanel } from "@/components/savings-measure-panel";
import { StockAdvicePanel } from "@/components/stock-advice-panel";
import { CompanySignature } from "@/components/company-signature";
import { SignOutButton } from "@/components/sign-out-button";
import { createFileRoute, Link, redirect } from "@tanstack/react-router";
import { useQueries, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { AppShell } from "@/components/app-shell";
import { Button } from "@/components/ui/button";
import { checkAccountAccess } from "@/lib/account-auth";
import { savingsDay } from "@/lib/savings";
import { compareMeterSavings, isMeterMetric } from "@/lib/meter-savings";
import { listenForReadingChanges } from "@/lib/reading-changes";
import { materialDifference, monthDay } from "@/lib/site-comparison";
import { loadComparisonReadings, loadComparisonSettings } from "@/lib/site-comparison-data";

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

const format = new Intl.NumberFormat("de-DE", { maximumFractionDigits: 2 });
const percent = new Intl.NumberFormat("de-DE", {
  style: "percent",
  maximumFractionDigits: 1,
  signDisplay: "exceptZero",
});
const euros = new Intl.NumberFormat("de-DE", { style: "currency", currency: "EUR" });
function shortDate(day: string) {
  return day.split("-").reverse().join(".");
}

function SavingsPage() {
  const { access } = Route.useRouteContext();
  const queryClient = useQueryClient();
  const currentMonth = savingsDay(new Date()).slice(0, 7);
  const [month, setMonth] = useState(() => monthDay(currentMonth, -1, 1).slice(0, 7));
  const scope = [access.userId, access.companyId];
  useEffect(
    () =>
      listenForReadingChanges(() => {
        void queryClient.invalidateQueries({
          queryKey: ["comparison-readings", access.userId, access.companyId],
        });
      }),
    [queryClient, access.userId, access.companyId],
  );
  const settings = useQuery({
    queryKey: ["comparison-settings", ...scope],
    queryFn: () => loadComparisonSettings(access.companyId, access.companyName),
    refetchInterval: 60_000,
  });
  const sites = settings.data?.sites ?? [];
  const metrics = (settings.data?.metrics ?? []).filter(isMeterMetric);
  const materials = (settings.data?.metrics ?? []).filter((metric) => !isMeterMetric(metric));
  const readings = useQueries({
    queries: metrics.map((metric) => ({
      queryKey: ["comparison-readings", ...scope, month, metric.id],
      queryFn: ({ signal }: { signal: AbortSignal }) =>
        loadComparisonReadings(access.companyId, month, metric.id, signal),
      enabled: sites.length > 0,
      refetchInterval: 15_000,
      refetchOnWindowFocus: "always" as const,
      refetchOnReconnect: "always" as const,
    })),
  });
  const pending =
    settings.isPending || (sites.length > 0 && readings.some((query) => query.isPending));
  const errored = settings.isError || (sites.length > 0 && readings.some((query) => query.isError));
  const comparisons = metrics.map((metric, i) => ({
    metric,
    ...compareMeterSavings(sites, readings[i]?.data ?? [], month, metric),
  }));
  return (
    <AppShell>
      <header className="dashboard-header">
        <div className="page-heading">
          <h1>Sparpotential</h1>
          <CompanySignature name={access.companyName} />
        </div>
        <label className="setup-field">
          Verbrauchsmonat
          <input
            type="month"
            value={month}
            max={currentMonth}
            onChange={(event) => {
              const value = event.target.value;
              if (/^[0-9]{4}-(0[1-9]|1[0-2])$/.test(value) && value <= currentMonth)
                setMonth(value);
            }}
          />
        </label>
        <SignOutButton />
      </header>
      {errored ? (
        <div role="alert" className="report-panel">
          Die Vergleichsdaten konnten nicht geladen werden.{" "}
          <Button
            variant="outline"
            onClick={() => {
              void settings.refetch();
              if (sites.length > 0) readings.forEach((query) => void query.refetch());
            }}
          >
            Erneut versuchen
          </Button>
        </div>
      ) : pending ? (
        <p role="status">Ablesungen werden verglichen …</p>
      ) : (
        <section className="report-panel">
          <h2>Wo lohnt sich ein Blick?</h2>
          <p>
            Dieselbe Vergleichsbasis wie im <Link to="/uebersichten">Standortvergleich</Link>: Strom
            pro m², Wasser pro{" "}
            {metrics.find((metric) => metric.id === "wasser")?.basis.label ?? "Kapazitätseinheit"}.
          </p>
          {comparisons.map(({ metric, comparable, count, opportunities }) => (
            <section className="my-4" key={metric.id}>
              <h3 className="font-heading text-xl font-bold">{metric.label}</h3>
              {!comparable ? (
                <p>
                  Noch kein Monatsvergleich möglich ({count} von {sites.length} Standorten mit
                  passenden Daten). Benötigt werden mindestens drei Standorte mit eindeutigen
                  Monatsgrenzen und hinterlegter Bezugsgröße.
                </p>
              ) : !opportunities.length ? (
                <p>Kein deutlicher Mehrverbrauch unter den {count} verglichenen Standorten.</p>
              ) : (
                opportunities.map((row) => (
                  <article className="my-4 rounded-xl border p-4" key={month + ":" + row.site.id}>
                    <h4 className="font-heading text-xl font-bold">{row.site.name}</h4>
                    <strong className="text-2xl">
                      {format.format(row.quantity)} {row.unit} Mehrverbrauch
                    </strong>
                    <p>
                      {percent.format(row.difference)} zum Unternehmenswert · {count} von{" "}
                      {sites.length} Standorten · {shortDate(row.from)} bis {shortDate(row.to)}
                    </p>
                    <EuroEstimate unit={row.unit} quantity={row.quantity} />
                  </article>
                ))
              )}
            </section>
          ))}
          <details className="mt-4">
            <summary>Wie wird das berechnet?</summary>
            <p>
              Der Unternehmenswert ergibt sich aus dem Gesamtverbrauch der vergleichbaren Standorte
              geteilt durch ihre gesamte Fläche bzw. Kapazität. TNC zeigt Mehrverbrauch ab{" "}
              {format.format(materialDifference * 100)} % über diesem Wert. Eine Ablesung am 1. des
              Folgemonats schließt den Verbrauchsmonat ab. Der Euro-Betrag ist der rechnerische
              Mehrverbrauch mal Arbeitspreis, keine garantierte Einsparung. Öffnungszeiten,
              Auslastung und Ausstattung können Unterschiede erklären.
            </p>
          </details>
        </section>
      )}
      {materials.length > 0 && sites.length > 0 && (
        <MaterialSavings
          userId={access.userId}
          companyId={access.companyId}
          month={month}
          sites={sites}
          materials={materials}
        />
      )}
      <StockAdvicePanel companyId={access.companyId} />
      <SavingsMeasurePanel company={access.companyId} key={access.companyId} />
    </AppShell>
  );
}

function EuroEstimate({ quantity, unit }: { quantity: number; unit: string }) {
  const [price, setPrice] = useState("");
  const rate = Number(price.replace(",", "."));
  return (
    <details className="mt-3">
      <summary>Potential in Euro berechnen</summary>
      <label className="setup-field mt-2">
        Arbeitspreis in € pro {unit}
        <input
          inputMode="decimal"
          value={price}
          onChange={(event) => setPrice(event.target.value)}
        />
      </label>
      {price && (
        <p aria-live="polite">
          {Number.isFinite(quantity * rate) && rate > 0
            ? euros.format(quantity * rate) + " rechnerisches Potential im Zeitraum"
            : "Bitte einen positiven Arbeitspreis eingeben."}
        </p>
      )}
    </details>
  );
}
