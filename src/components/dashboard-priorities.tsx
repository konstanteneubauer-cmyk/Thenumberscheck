import { useEffect, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { ArrowRightLeft, ClipboardList, MapPin } from "lucide-react";
import { Button } from "./ui/button";
import { euro, dateLabel } from "./savings-ui";
import { loadComparisonSettings, loadComparisonReadings } from "@/lib/site-comparison-data";
import { loadSiteReadings, type HistoryCursor, type SiteReading } from "@/lib/company-readings";
import { countedUnit } from "@/lib/material-unit";
import { savingsDay } from "@/lib/savings";
import { savingsReports } from "@/lib/savings-overview";
import { materialDifference, monthName, monthDay } from "@/lib/site-comparison";
import { meterMonth } from "@/lib/site-history";
import { listenForReadingChanges } from "@/lib/reading-changes";
import { branchPrice, priceNumber } from "@/lib/utility-prices";
import "./savings.css";

async function latestStock(site: string, ids: string[], today: string, signal: AbortSignal) {
  const remaining = new Set(ids);
  const items = new Map<string, SiteReading>();
  let cursor: HistoryCursor | null = null;
  while (remaining.size) {
    signal.throwIfAborted();
    const page = await loadSiteReadings(site, cursor, "betriebsmittel");
    for (const r of page.readings) {
      if (
        r.material_id &&
        savingsDay(new Date(r.recorded_at)) <= today &&
        remaining.delete(r.material_id)
      )
        items.set(r.material_id, r);
    }
    cursor = page.next;
    if (!cursor) break;
  }
  return items;
}

export function DashboardPriorities({
  companyId,
  companyName,
  userId,
}: {
  companyId: string;
  companyName: string;
  userId: string;
}) {
  const [picked, setPicked] = useState("");
  const today = savingsDay(new Date());
  const month = today.slice(0, 7);
  const previousMonth = monthDay(month, -1, 1).slice(0, 7);
  const queryClient = useQueryClient();

  useEffect(
    () =>
      listenForReadingChanges(() => {
        void queryClient.invalidateQueries({
          queryKey: ["dashboard-priorities", userId, companyId],
        });
      }),
    [companyId, queryClient, userId],
  );
  const settings = useQuery({
    queryKey: ["comparison-settings", userId, companyId],
    queryFn: () => loadComparisonSettings(companyId, companyName),
    refetchInterval: 60000,
  });
  const data = settings.data;
  const sites = data?.sites ?? [];
  const site = sites.find((s) => s.id === picked) ?? sites[0];
  const materials = (data?.metrics ?? []).filter((m) => m.id !== "strom" && m.id !== "wasser");
  const readings = useQuery({
    queryKey: [
      "dashboard-priorities",
      userId,
      companyId,
      today,
      sites.map((s) => s.id),
      materials.map((m) => m.id),
    ],
    enabled: !!site,
    refetchInterval: 15000,
    refetchOnWindowFocus: "always",
    refetchOnReconnect: "always",
    queryFn: async ({ signal }) => {
      const periods = [previousMonth, month];
      const [stocks, meters, articles] = await Promise.all([
        Promise.all(
          sites.map((s) =>
            latestStock(
              s.id,
              materials.map((m) => m.id),
              today,
              signal,
            ),
          ),
        ),
        Promise.all(
          (["strom", "wasser"] as const).flatMap((type) =>
            periods.map(async (period) =>
              (await loadComparisonReadings(companyId, period, type, signal)).map((r) => ({
                ...r,
                reading_type: type,
                material_id: null,
              })),
            ),
          ),
        ),
        Promise.all(
          materials.map(async (metric) =>
            (await loadComparisonReadings(companyId, month, metric.id, signal)).map((r) => ({
              ...r,
              reading_type: "betriebsmittel",
              material_id: metric.id,
            })),
          ),
        ),
      ]);
      return {
        stocks: new Map(sites.map((s, i) => [s.id, stocks[i]!])),
        meters: [...meters.flat(), ...articles.flat()],
      };
    },
  });
  if (settings.isError || readings.isError)
    return (
      <p role="alert">
        Standortübersicht konnte nicht geladen werden.{" "}
        <Button
          onClick={() => {
            void settings.refetch();
            if (site) void readings.refetch();
          }}
        >
          Erneut versuchen
        </Button>
      </p>
    );
  if (!data) return <p role="status">Standorte werden geladen …</p>;
  if (!site) return null;
  const snapshot = readings.data;
  const report = snapshot && savingsReports(data, snapshot.meters, [previousMonth], today)[0];
  const currentReport = snapshot && savingsReports(data, snapshot.meters, [month], today)[0];
  const energy =
    report &&
    [report.strom, report.wasser]
      .flatMap((m) => {
        const row = m.rows.find((r) => r.site.id === site.id);
        return row?.saving && row.saving > 0 ? [{ metric: m.metric, row, saving: row.saving }] : [];
      })
      .sort((a, b) => b.saving - a.saving)[0];
  const percent = new Intl.NumberFormat("de-DE", {
    style: "percent",
    maximumFractionDigits: 1,
    signDisplay: "exceptZero",
  });
  const monthlyAlerts = snapshot
    ? data.metrics.flatMap((metric) => {
        const metricId = metric.id;
        const isMeter = metricId === "strom" || metricId === "wasser";
        const rows = meterMonth(
          sites,
          snapshot.meters.filter((reading) =>
            isMeter ? reading.reading_type === metricId : reading.material_id === metricId,
          ),
          month,
          metric,
        );
        return [...rows].flatMap(([siteId, row]) => {
          if (
            row.difference === null ||
            row.difference < materialDifference - 1e-12 ||
            !row.measured
          )
            return [];
          const branch = sites.find((item) => item.id === siteId);
          if (!branch) return [];
          const saving =
            isMeter && currentReport?.[metricId as "strom" | "wasser"].rows.find((item) => item.site.id === siteId)?.saving;
          const unitScale = metricId === "wasser" ? 1000 : 1;
          const excess =
            row.reference === null
              ? null
              : Math.max(0, row.measured.amount - row.reference * row.size) / unitScale;
          const unit = metricId === "wasser" ? "m³" : metric.unit;
          const referenceLabel = isMeter ? "Filialschnitt" : "Standortdurchschnitt";
          return [
            {
              key: "anomaly:" + metricId + ":" + siteId,
              title: isMeter ? metric.label + "verbrauch prüfen" : metric.label + " prüfen",
              detail:
                branch.name +
                " · " +
                monthName(month) +
                " · " +
                percent.format(row.difference) +
                " über dem " +
                referenceLabel +
                ".",
              value: percent.format(row.difference),
              note:
                saving && saving > 0
                  ? "Geschätztes Sparpotential: " + euro(saving)
                  : excess && excess > 0
                    ? "Mehrverbrauch: " + excess.toLocaleString("de-DE", { maximumFractionDigits: 2 }) + " " + unit
                    : "Vergleich im Standortvergleich prüfen.",
              priority: row.difference,
              siteId,
              month,
              ...(isMeter ? { metricId: metricId as "strom" | "wasser" } : { articleId: metricId }),
            },
          ];
        });
      })
    : [];
  const energyMonth = previousMonth;
  const measured = energy?.row.measured;
  const full =
    measured?.from === previousMonth + "-01" && (measured.whole || measured.to === monthDay(previousMonth, 1, 0));
  const missingItems = snapshot
    ? sites.flatMap((branch) =>
        materials.flatMap((metric) => {
          const reading = snapshot.stocks.get(branch.id)?.get(metric.id);
          return reading && Number(reading.value) === 0
            ? [{ branch, metric, reading }]
            : [];
        }),
      )
    : [];
  const missing = materials.find(
    (m) => Number(snapshot?.stocks.get(site.id)?.get(m.id)?.value) === 0,
  );
  const last = missing && snapshot?.stocks.get(site.id)?.get(missing.id);
  const donor =
    missing &&
    sites
      .filter((s) => s.id !== site.id)
      .flatMap((s) => {
        const r = snapshot?.stocks.get(s.id)?.get(missing.id);
        return r &&
          last &&
          countedUnit(1, r.unit) === countedUnit(1, last.unit) &&
          Number(r.value) > 0
          ? [{ site: s, reading: r }]
          : [];
      })
      .sort((a, b) => Number(b.reading.value) - Number(a.reading.value))[0];
  const purchase = materials
    .flatMap((m) => {
      const own = priceNumber(branchPrice(m.tariff, site.id));
      if (own === null) return [];
      return sites
        .filter((s) => s.id !== site.id)
        .flatMap((other) => {
          const price = priceNumber(branchPrice(m.tariff, other.id));
          return price !== null && price < own
            ? [{ metric: m, own, price, other, delta: own - price }]
            : [];
        });
    })
    .sort((a, b) => b.delta - a.delta)[0];
  const tasks: {
    key: string;
    title: string;
    detail: string;
    value: string;
    note: string;
    annual?: string;
    priority: number;
    siteId?: string;
    month?: string;
    metricId?: "strom" | "wasser";
    articleId?: string;
  }[] = monthlyAlerts.map((alert) => ({ ...alert }));
  for (const item of missingItems)
    tasks.push({
      key: "missing:" + item.branch.id + ":" + item.metric.id,
      title: item.metric.label + " fehlt",
      detail: item.branch.name + " · Bestand prüfen.",
      value: "0 " + countedUnit(0, item.reading.unit),
      note: "Zuletzt gezählt am " + dateLabel(savingsDay(new Date(item.reading.recorded_at))),
      priority: 0,
    });
  if (energy)
    tasks.push({
      key: "saving:" + energy.metric.id + ":" + site.id,
      title: energy.metric.label + "verbrauch prüfen",
      detail:
        site.name + " · " + monthName(energyMonth) +
        " · " +
        (energy.metric.id === "strom"
          ? "Gerätelaufzeiten prüfen."
          : "Wasserverbrauch und mögliche Leckagen prüfen."),
      value: euro(energy.saving),
      note: "Geschätztes Sparpotential",
      annual: full
        ? euro(energy.saving) + " × 12 = " + euro(energy.saving * 12) + " pro Jahr"
        : undefined,
      priority: 0,
    });
  if (purchase)
    tasks.push({
      key: "purchase:" + purchase.metric.id + ":" + site.id,
      title: purchase.metric.label + " günstiger einkaufen",
      detail: "Einkaufskondition von " + purchase.other.name + " prüfen.",
      value: euro(purchase.own) + " netto",
      note: "Aktueller Preis je " + countedUnit(1, purchase.metric.unit) + " (" + site.name + ")",
      priority: 0,
    });
  tasks.sort((a, b) => b.priority - a.priority);
  return (
    <section className="sp-page mb-6">
      <h2>Standorte im Überblick</h2>
      <div className="my-4 flex flex-wrap gap-3" aria-label="Standortauswahl">
        {sites.map((s) => (
          <Button
            key={s.id}
            aria-pressed={s.id === site.id}
            variant={site.id === s.id ? "gold" : "outline"}
            onClick={() => setPicked(s.id)}
          >
            <MapPin />
            {s.name}
          </Button>
        ))}
      </div>
      {!snapshot ? (
        <p role="status">Bestände und Sparpotential werden geladen …</p>
      ) : (
        <div className="grid gap-4 xl:grid-cols-[1.4fr_1fr]">
          <section className="sp-panel">
            <div className="sp-bar">
              <ClipboardList />
              <h2>Prüfreihenfolge · {tasks.length} Prüfpunkte</h2>
            </div>
            <ol className="px-4">
              {tasks.map((task, i) => (
                <li
                  className="grid grid-cols-[auto_minmax(0,1.3fr)_minmax(0,1fr)] items-start gap-2 sm:gap-4 border-b border-border py-4 last:border-0"
                  key={task.key}
                >
                  <b className="rounded-full border border-gold px-2">{i + 1}</b>
                  <div>
                    {task.metricId && task.month && task.siteId ? (
                      <h3>
                        <Link to="/uebersichten" search={{ standort: task.siteId, monat: task.month, bereich: task.metricId }}>
                          {task.title}
                        </Link>
                      </h3>
                    ) : task.articleId && task.month && task.siteId ? (
                      <h3>
                        <Link to="/uebersichten" search={{ standort: task.siteId, monat: task.month, artikel: task.articleId }}>
                          {task.title}
                        </Link>
                      </h3>
                    ) : (
                      <h3>{task.title}</h3>
                    )}
                    <p>{task.detail}</p>
                  </div>
                  <div className="border-l border-gold pl-2 sm:pl-4">
                    <strong>{task.value}</strong>
                    <p>{task.note}</p>
                    {task.annual && <p>Jahreshochrechnung · {task.annual}</p>}
                  </div>
                </li>
              ))}
            </ol>
            {!tasks.length && (
              <p className="p-4">
                Aus den vorhandenen Zählungen und Preisen ergibt sich aktuell kein konkreter
                Prüfpunkt.
              </p>
            )}
          </section>
          <section className="sp-panel">
            <div className="sp-bar">
              <ArrowRightLeft />
              <h2>
                {donor && purchase && donor.site.id === purchase.other.id
                  ? "Vergleich mit " + donor.site.name
                  : "Standorte im Vergleich"}
              </h2>
            </div>
            <div className="sp-body space-y-3">
              {missing && last && (
                <ComparisonRow
                  title={"Bestand " + missing.label}
                  site={site.name}
                  value={"0 " + countedUnit(0, last.unit)}
                  peer={donor?.site.name ?? "Weitere Standorte"}
                  peerValue={
                    donor
                      ? Number(donor.reading.value).toLocaleString("de-DE") +
                        " " +
                        countedUnit(Number(donor.reading.value), donor.reading.unit)
                      : "Kein positiver Bestand"
                  }
                  note={donor ? "Gesamtbestand · Eigenbedarf prüfen." : undefined}
                />
              )}
              {purchase && (
                <ComparisonRow
                  title={"Preis " + purchase.metric.label}
                  site={site.name}
                  value={euro(purchase.own) + " netto"}
                  peer={purchase.other.name}
                  peerValue={euro(purchase.price) + " netto"}
                  note={
                    euro(purchase.delta) +
                    " je " +
                    countedUnit(1, purchase.metric.unit) +
                    " möglich"
                  }
                />
              )}
              {energy && !missing && !purchase && (
                <p>
                  {energy.metric.label} · Vergleich mit{" "}
                  {report?.[energy.metric.id === "strom" ? "strom" : "wasser"].leader?.site.name} im{" "}
                  {monthName(month)}.
                </p>
              )}
              <Button variant="outline" asChild>
                <Link
                  to="/uebersichten"
                  search={{
                    standort: site.id,
                    ...(energy
                      ? {
                          monat: month,
                          bereich:
                            energy.metric.id === "strom" ? ("strom" as const) : ("wasser" as const),
                        }
                      : purchase
                        ? { artikel: purchase.metric.id }
                        : {}),
                  }}
                >
                  Standortvergleich öffnen
                </Link>
              </Button>
            </div>
          </section>
        </div>
      )}
    </section>
  );
}

function ComparisonRow({
  title,
  site,
  value,
  peer,
  peerValue,
  note,
}: {
  title: string;
  site: string;
  value: string;
  peer: string;
  peerValue: string;
  note: string | undefined;
}) {
  return (
    <div className="grid grid-cols-[1.15fr_1fr_1fr] items-center gap-2 border-b border-border py-3 [overflow-wrap:anywhere]">
      <h3>{title}</h3>
      <div className="border-l border-gold pl-2 sm:pl-3">
        <span>{site}</span>
        <strong className="block">{value}</strong>
      </div>
      <div className="border-l border-gold pl-2 sm:pl-3">
        <span>{peer}</span>
        <strong className="block">{peerValue}</strong>
        {note && <small>{note}</small>}
      </div>
    </div>
  );
}
