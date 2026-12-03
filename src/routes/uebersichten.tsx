import { CompanySignature } from "@/components/company-signature";
import { listenForReadingChanges } from "@/lib/reading-changes";
import { useEffect, useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute, Link, redirect } from "@tanstack/react-router";
import { CheckCircle2, ClipboardList, Droplets, Info, Zap } from "lucide-react";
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
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { checkAccountAccess } from "@/lib/account-auth";
import { savingsDay } from "@/lib/savings";
import {
  compareSites,
  monthDay,
  monthName,
  monthOptions,
  type ComparisonMetric,
  type ComparisonSite,
  type Sample,
  type SiteResult,
} from "@/lib/site-comparison";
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
const percent = new Intl.NumberFormat("de-DE", {
  style: "percent",
  maximumFractionDigits: 1,
  signDisplay: "exceptZero",
});
const moment = new Intl.DateTimeFormat("de-DE", {
  dateStyle: "medium",
  timeStyle: "short",
  timeZone: "Europe/Berlin",
});
const shortDate = (day: string) => day.split("-").reverse().join(".");
const unitLabel = (metric: ComparisonMetric) => metric.unit + "/" + metric.basis.label;
const valueWithUnit = (n: number, unit: string) => number.format(n) + " " + unit;
const refreshMs = 15_000;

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
  const [pickedMetric, setMetric] = useState("strom");
  const scope = [access.userId, access.companyId];
  const settings = useQuery({
    queryKey: ["comparison-settings", ...scope],
    queryFn: () => loadComparisonSettings(access.companyId, access.companyName),
    refetchInterval: 60_000,
  });
  const month = pickedMonth || (settings.data?.earliest === current ? current : previous);
  const earliest = settings.data?.earliest;
  const firstOption = earliest && earliest < previous ? earliest : previous;
  const months = useMemo(() => monthOptions(current, firstOption), [current, firstOption]);
  const metric =
    settings.data?.metrics.find((m) => m.id === pickedMetric) ?? settings.data?.metrics[0];
  const readings = useQuery({
    queryKey: ["comparison-readings", ...scope, month, metric?.id],
    queryFn: ({ signal }) => loadComparisonReadings(access.companyId, month, metric!.id, signal),
    enabled: !!metric && !!settings.data?.sites.length,
    refetchInterval: refreshMs,
    refetchOnWindowFocus: "always",
    refetchOnReconnect: "always",
  });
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
      ) : !settings.data || !metric ? (
        <p role="status">Standorte werden geladen …</p>
      ) : !settings.data.sites.length ? (
        <section className="report-panel">
          <h2>Ersten Standort anlegen</h2>
          <p>Sobald Standorte und Ablesungen vorliegen, sehen Sie hier Ihre Verbrauchswerte.</p>
          <Button variant="gold" asChild>
            <Link to="/filialen">Standorte verwalten</Link>
          </Button>
        </section>
      ) : (
        <>
          <div className="comparison-filters">
            <Choice label="Vergleichsmonat" value={month} options={months} onChange={setMonth} />
            <Choice
              label="Kennzahl"
              value={metric.id}
              options={settings.data.metrics}
              onChange={setMetric}
            />
          </div>
          {readings.isError ? (
            <LoadError retry={() => void readings.refetch()} />
          ) : !readings.data ? (
            <p role="status">Ablesungen werden verglichen …</p>
          ) : metric.id === "strom" || metric.id === "wasser" ? (
            <MeterOverview
              key={month + metric.id}
              sites={settings.data.sites}
              samples={readings.data}
              metric={metric}
              month={month}
            />
          ) : (
            <MaterialOverview
              sites={settings.data.sites}
              samples={readings.data}
              metric={metric}
              month={month}
            />
          )}
        </>
      )}
    </AppShell>
  );
}

function MeterOverview({
  sites,
  samples,
  metric,
  month,
}: {
  sites: ComparisonSite[];
  samples: Sample[];
  metric: ComparisonMetric;
  month: string;
}) {
  const result = useMemo(
    () => compareSites(sites, samples, month, metric),
    [sites, samples, month, metric],
  );
  const { priority, peers, period, reference, rows } = result;
  const [detailId, setDetail] = useState<string | null>(null);
  const detail = rows.find((row) => row.site.id === detailId);
  const unit = unitLabel(metric);
  const timeRange = period ? shortDate(period.from) + " bis " + shortDate(period.to) : "";
  const eligible = peers.length >= 3;
  const dual = peers.length === 2;
  const top = peers[0],
    lower = peers[1];
  const Icon = priority ? (metric.id === "strom" ? Zap : Droplets) : eligible ? CheckCircle2 : Info;
  let title = "Für den Vergleich fehlen passende Ablesungen";
  let note =
    "Jeder Standort braucht einen Anfangs- und Endstand für denselben Zeitraum und eine gültige Bezugsgröße.";
  if (priority) {
    title = priority.site.name + " verbraucht mehr " + metric.label + " pro " + metric.basis.label;
    note =
      valueWithUnit(priority.excess!, metric.unit) +
      " mehr als beim Unternehmenswert für diesen Standort.";
  } else if (eligible) {
    title =
      reference === 0
        ? "Alle verglichenen Standorte melden null Verbrauch"
        : "Kein Standort liegt deutlich über dem Unternehmenswert";
    note = "Verglichen wurden " + peers.length + " von " + sites.length + " Standorten.";
  } else if (dual && top && lower) {
    title = "Zwei Standorte im Vergleich";
    if (top.intensity === lower.intensity) {
      note = top.site.name + " und " + lower.site.name + " liegen gleichauf.";
    } else if (lower.intensity! > 0) {
      const more = percent.format(top.intensity! / lower.intensity! - 1).replace("+", "");
      note =
        top.site.name +
        " verbraucht pro " +
        metric.basis.label +
        " " +
        more +
        " mehr " +
        metric.label +
        " als " +
        lower.site.name +
        ".";
    } else {
      note =
        top.site.name +
        " liegt bei " +
        valueWithUnit(top.intensity!, unit) +
        ", " +
        lower.site.name +
        " bei null.";
    }
  } else if (sites.length === 1) {
    title = "Ein Standort erfasst";
    note =
      "Hier sehen Sie den Einzelwert. Für einen Standortvergleich wird ein weiterer Standort benötigt.";
  }
  return (
    <div className="comparison-page">
      {period && !period.whole && (
        <p className="comparison-period">
          <Info size={17} /> Teilzeitraum {timeRange} · Für den vollen Monat fehlen Grenzablesungen.
        </p>
      )}
      <section
        className={priority ? "comparison-notice is-priority" : "comparison-notice"}
        aria-label="Vergleichshinweis"
      >
        <span className="comparison-icon">
          <Icon aria-hidden="true" />
        </span>
        <div className="comparison-message">
          {priority && <strong className="comparison-kicker">Zuerst prüfen</strong>}
          <h2>{title}</h2>
          <p>{note}</p>
        </div>
        {priority && (
          <div className="comparison-action">
            <strong>{percent.format(priority.difference!)}</strong>
            <span>zum Unternehmenswert</span>
            <Button variant="gold" onClick={() => setDetail(priority.site.id)}>
              Standort prüfen
            </Button>
          </div>
        )}
      </section>
      <section aria-label="Verbrauch je Standort">
        <h2 className="comparison-list-title">Ihre Standorte</h2>
        <ul className="comparison-list">
          {rows.map((row) => (
            <li key={row.site.id}>
              <button
                type="button"
                className={row === priority ? "is-priority" : ""}
                onClick={() => setDetail(row.site.id)}
              >
                <strong>{row.site.name}</strong>
                <span>{row.reason || valueWithUnit(row.intensity!, unit)}</span>
              </button>
            </li>
          ))}
        </ul>
        {reference !== null && (
          <p className="comparison-reference">
            Unternehmenswert <strong>{valueWithUnit(reference, unit)}</strong> · {peers.length} von{" "}
            {sites.length} Standorten
          </p>
        )}
      </section>
      <details className="comparison-method">
        <summary>Wie wird verglichen?</summary>
        <p>
          Der Monatsverbrauch ist die Differenz zwischen dem eindeutigen Zählerstand am 1. des
          Monats und am 1. des Folgemonats. Fehlt eine Grenze, zeigt TNC den tatsächlich abgelesenen
          Teilzeitraum mit Datum.
        </p>
        <p>
          Verglichen werden Standorte mit gleichen Anfangs- und Endtagen. Ab drei Standorten teilt
          TNC deren Gesamtverbrauch durch die Summe der aktuell hinterlegten{" "}
          {metric.id === "strom" ? "Flächen" : "Kapazitäten"}. Ab 15 % Mehrverbrauch wird der
          Standort mit der größten zusätzlichen Menge zuerst angezeigt. Auslastung und
          Öffnungszeiten können Unterschiede erklären.
        </p>
      </details>
      <Dialog
        open={!!detail}
        onOpenChange={(open) => {
          if (!open) setDetail(null);
        }}
      >
        <DialogContent className="comparison-dialog">
          <DialogHeader>
            <DialogTitle>{detail?.site.name}</DialogTitle>
            <DialogDescription>
              {metric.label} · {monthName(month)}
            </DialogDescription>
          </DialogHeader>
          {detail && (
            <SiteDetails row={detail} metric={metric} peers={peers} reference={reference} />
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}

function SiteDetails({
  row,
  metric,
  peers,
  reference,
}: {
  row: SiteResult;
  metric: ComparisonMetric;
  peers: SiteResult[];
  reference: number | null;
}) {
  const m = row.measured;
  const unit = unitLabel(metric);
  return (
    <>
      {row.reason && <p className="comparison-reason">{row.reason}</p>}
      {m && (
        <dl className="comparison-values">
          <dt>Anfangsstand · {moment.format(new Date(m.first.recorded_at))}</dt>
          <dd>{valueWithUnit(m.first.value, m.first.unit)}</dd>
          <dt>Endstand · {moment.format(new Date(m.last.recorded_at))}</dt>
          <dd>{valueWithUnit(m.last.value, m.last.unit)}</dd>
          <dt>Verbrauch im Zeitraum</dt>
          <dd>{valueWithUnit(m.amount, metric.unit)}</dd>
          {row.size > 0 && (
            <>
              <dt>{metric.id === "strom" ? "Hinterlegte Fläche" : "Hinterlegte Kapazität"}</dt>
              <dd>
                {number.format(row.size)}{" "}
                {metric.basis.key === "area" ? "m²" : "(" + metric.basis.label + ")"}
              </dd>
            </>
          )}
          {row.intensity !== null && (
            <>
              <dt>Verbrauch pro {metric.basis.label}</dt>
              <dd>{valueWithUnit(row.intensity, unit)}</dd>
            </>
          )}
          {reference !== null && !row.reason && (
            <>
              <dt>Unternehmenswert</dt>
              <dd>{valueWithUnit(reference, unit)}</dd>
            </>
          )}
          {row.difference !== null && (
            <>
              <dt>Abweichung</dt>
              <dd>{percent.format(row.difference)}</dd>
            </>
          )}
        </dl>
      )}
      {m && !row.reason && peers.length > 1 && (
        <p>Verglichene Standorte: {peers.map((p) => p.site.name).join(", ")}.</p>
      )}
      {!m && <p>Bitte prüfen Sie die gespeicherten Ablesungen dieses Standorts.</p>}
      {!m && (
        <Button variant="gold" asChild>
          <Link to="/ablesungen">Zu den Ablesungen</Link>
        </Button>
      )}
    </>
  );
}

function MaterialOverview({
  sites,
  samples,
  metric,
  month,
}: {
  sites: ComparisonSite[];
  samples: Sample[];
  metric: ComparisonMetric;
  month: string;
}) {
  const latest = new Map<string, Sample>();
  const conflicting = new Set<string>();
  for (const sample of samples) {
    if (savingsDay(new Date(sample.recorded_at)).slice(0, 7) !== month) continue;
    const before = latest.get(sample.branch_id);
    if (!before || Date.parse(sample.recorded_at) > Date.parse(before.recorded_at)) {
      latest.set(sample.branch_id, sample);
      conflicting.delete(sample.branch_id);
    } else if (
      Date.parse(sample.recorded_at) === Date.parse(before.recorded_at) &&
      (before.value !== sample.value || before.unit !== sample.unit)
    ) {
      conflicting.add(sample.branch_id);
    }
  }
  return (
    <section className="comparison-page">
      <div className="comparison-notice">
        <span className="comparison-icon">
          <ClipboardList />
        </span>
        <div className="comparison-message">
          <h2>Zuletzt gezählter Lagerbestand</h2>
          <p>
            Jeder Wert ist eine Bestandsaufnahme im gewählten Monat. Für den Verbrauch wären
            zusätzlich Lieferungen und Umlagerungen erforderlich.
          </p>
        </div>
      </div>
      <div>
        <h2 className="comparison-list-title">{metric.label}</h2>
        <ul className="comparison-list">
          {sites.map((site) => {
            const row = latest.get(site.id);
            const size = Number((site.counts[metric.basis.key] ?? "").replace(",", "."));
            return (
              <li key={site.id}>
                <div>
                  <strong>{site.name}</strong>
                  <span>
                    {conflicting.has(site.id) ? (
                      "Zählstände zum selben Zeitpunkt prüfen"
                    ) : row ? (
                      <>
                        {valueWithUnit(row.value, row.unit)} ·{" "}
                        {moment.format(new Date(row.recorded_at))}
                        <small className="block">
                          {size > 0 && row.unit === metric.unit
                            ? valueWithUnit(row.value / size, unitLabel(metric))
                            : "Bezugsgröße oder Einheit prüfen"}
                        </small>
                      </>
                    ) : (
                      "Zählung fehlt"
                    )}
                  </span>
                </div>
              </li>
            );
          })}
        </ul>
      </div>
    </section>
  );
}
