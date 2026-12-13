import { useEffect, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { ArrowRightLeft, ClipboardList } from "lucide-react";
import { WeeklyReadingStatus } from "./weekly-reading-status";
import { weeklyReadings } from "@/lib/weekly-readings";
import { Button } from "./ui/button";
import { euro, dateLabel } from "./savings-ui";
import { loadComparisonSettings, loadComparisonReadings } from "@/lib/site-comparison-data";
import { loadSiteReadings, type HistoryCursor, type SiteReading } from "@/lib/company-readings";
import { countedUnit } from "@/lib/material-unit";
import { meterUnit, savingsDay } from "@/lib/savings";
import { savingsReports } from "@/lib/savings-overview";
import { monthName, monthDay, type Measured } from "@/lib/site-comparison";
import { listenForReadingChanges } from "@/lib/reading-changes";
import "./savings.css";

type ComparisonTarget = {
  standort: string;
  monat: string;
  bereich?: "strom" | "wasser";
  artikel?: string;
};

type Priority = {
  key: string;
  title: string;
  detail: string;
  amount: number | null;
  fallback?: string;
  note: string;
  annual?: string | undefined;
  target: ComparisonTarget;
};

const percent = new Intl.NumberFormat("de-DE", {
  style: "percent",
  maximumFractionDigits: 1,
  signDisplay: "exceptZero",
});

function fullMonth(month: string, period: Measured) {
  return period.from === month + "-01" && (period.whole || period.to === monthDay(month, 1, 0));
}

function periodLabel(month: string, period: Measured | null) {
  if (!period || fullMonth(month, period)) return monthName(month);
  return dateLabel(period.from) + " – " + dateLabel(period.to);
}

function extraUsage(excess: number | null, unit: string) {
  if (excess === null) return "";
  return " · " + excess.toLocaleString("de-DE", { maximumFractionDigits: 2 }) +
    " " + countedUnit(excess, unit) + " Mehrverbrauch";
}

// Use period totals only. Missing prices and counts are not zero-cost estimates.
function byAmount(a: { amount: number | null }, b: { amount: number | null }) {
  if (a.amount === null) return b.amount === null ? 0 : 1;
  return b.amount === null ? -1 : b.amount - a.amount;
}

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
  const [today, setToday] = useState(() => savingsDay(new Date()));
  useEffect(() => {
    // Roll the query window forward even when an open dashboard has no new data.
    const updateDay = () => setToday(savingsDay(new Date()));
    const timer = window.setInterval(updateDay, 15000);
    document.addEventListener("visibilitychange", updateDay);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", updateDay);
    };
  }, []);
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
        // Adjacent month queries overlap at the boundary. Count each reading once.
        points: Array.from(
          new Map([...meters.flat(), ...articles.flat()].map((point) => [point.id, point])).values(),
        ),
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
  const [current, previous] = snapshot
    ? savingsReports(data, snapshot.points, [month, previousMonth], today)
    : [];
  const candidates: Priority[] = [];

  // Use the amount for the same site, metric and period as the comparison.
  if (current) {
    for (const id of ["strom", "wasser"] as const) {
      const meter = current[id];
      for (const row of meter.rows) {
        if (row.flaggedDifference === null) continue;
        candidates.push({
          key: "anomaly:" + id + ":" + row.site.id,
          title: meter.metric.label + "verbrauch prüfen",
          detail: row.site.name + " · " + periodLabel(month, row.measured) +
            " · " + percent.format(row.flaggedDifference) + " zum Filialschnitt",
          amount: row.saving,
          note: row.saving === null
            ? "Tarif fehlt" + extraUsage(row.excess, meterUnit[id])
            : "Mehrkosten gegenüber " + meter.leader?.site.name,
          target: { standort: row.site.id, monat: month, bereich: id },
        });
      }
    }
    for (const article of current.materials) {
      for (const row of article.rows) {
        if (row.flaggedDifference === null) continue;
        candidates.push({
          key: "anomaly:" + article.metric.id + ":" + row.site.id,
          title: article.metric.label + " · Verbrauch prüfen",
          detail: row.site.name + " · " + periodLabel(month, row.measured) +
            " · " + percent.format(row.flaggedDifference) + " zum Standortdurchschnitt",
          amount: row.consumption,
          note: row.consumption !== null
            ? "Geschätzte Mehrkosten gegenüber " + article.leader?.site.name
            : row.rate === null
              ? "Einkaufspreis fehlt" + extraUsage(row.excess, article.unit)
              : "Verbrauch noch nicht bezifferbar",
          target: { standort: row.site.id, monat: month, artikel: article.metric.id },
        });
      }
    }
  }

  if (previous) {
    for (const id of ["strom", "wasser"] as const) {
      const meter = previous[id];
      const row = meter.rows.find((entry) => entry.site.id === site.id);
      if (!row?.measured || row.saving === null || row.saving <= 0) continue;
      candidates.push({
        key: "saving:" + id + ":" + site.id,
        title: meter.metric.label + "verbrauch prüfen",
        detail: site.name + " · " + periodLabel(previousMonth, row.measured) + " · " +
          (id === "strom" ? "Gerätelaufzeiten prüfen." : "Zählerstand und Leitungen prüfen."),
        amount: row.saving,
        note: "Geschätztes Sparpotential",
        annual: fullMonth(previousMonth, row.measured)
          ? euro(row.saving) + " × 12 = " + euro(row.saving * 12) + " pro Jahr"
          : undefined,
        target: { standort: site.id, monat: previousMonth, bereich: id },
      });
    }
  }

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
  for (const { branch, metric, reading } of missingItems) {
    const day = savingsDay(new Date(reading.recorded_at));
    candidates.push({
      key: "missing:" + branch.id + ":" + metric.id,
      title: metric.label + " fehlt",
      detail: branch.name + " · Bestand prüfen.",
      amount: null,
      fallback: "0 " + countedUnit(0, reading.unit),
      note: "Zuletzt gezählt am " + dateLabel(day),
      target: { standort: branch.id, monat: day.slice(0, 7), artikel: metric.id },
    });
  }

  // The purchase estimate is based on the units left after reducing consumption.
  const purchases = (current?.materials ?? [])
    .flatMap(({ metric, unit, rows }) => {
      const row = rows.find((entry) => entry.site.id === site.id);
      if (!row?.best || row.rate === null || row.delta === null || row.delta <= 0) return [];
      return [{
        metric, unit, own: row.rate, other: row.best.site, price: row.best.rate,
        delta: row.delta, amount: row.purchase, period: row.measured,
      }];
    })
    .sort(byAmount);
  const purchase = purchases[0];
  for (const offer of purchases) {
    const perUnit = euro(offer.delta) + " je " + countedUnit(1, offer.unit);
    candidates.push({
      key: "purchase:" + offer.metric.id + ":" + site.id,
      title: offer.metric.label + " günstiger einkaufen",
      detail: site.name + " · " + periodLabel(month, offer.period) +
        " · Konditionen von " + offer.other.name + " prüfen.",
      amount: offer.amount,
      note: offer.amount === null
        ? perUnit + " günstiger · Menge fehlt"
        : "Einkaufsvorteil · " + perUnit,
      target: { standort: site.id, monat: month, artikel: offer.metric.id },
    });
  }

  // Keep all sites in the comparisons, but rank only the selected site's actions.
  const tasks = candidates.filter((task) => task.target.standort === site.id).sort(byAmount);
  const primary = tasks[0];
  return (
    <section className="sp-page mb-6">
      {snapshot && (
        <WeeklyReadingStatus
          summary={weeklyReadings(sites, data.readingPlan, snapshot, today)}
          today={today}
          selected={site.id}
          onSelect={setPicked}
        />
      )}
      {!snapshot ? (
        <p role="status">Ablesungen, Bestände und Sparpotential werden geladen …</p>
      ) : (
        <div className="grid gap-4 xl:grid-cols-[1.4fr_1fr]">
          <section className="sp-panel">
            <div className="sp-bar">
              <ClipboardList />
              <h2>{site.name} · Prüfreihenfolge</h2>
              {tasks.length > 1 && tasks[0]?.amount != null && <span>Höchster Betrag zuerst</span>}
            </div>
            <ol className="px-4" aria-label={"Prüfreihenfolge für " + site.name + " · " + tasks.length + (tasks.length === 1 ? " Prüfpunkt" : " Prüfpunkte")}>
              {tasks.map((task, i) => (
                <li
                  className="grid grid-cols-[auto_minmax(0,1fr)] sm:grid-cols-[auto_minmax(0,1.3fr)_minmax(0,1fr)] items-start gap-2 sm:gap-4 border-b border-border py-4 last:border-0 [overflow-wrap:anywhere]"
                  key={task.key}
                >
                  <b className={"rounded-full border border-gold px-2" +
                    (i === 0 && task.amount !== null ? " bg-gold/25" : "")}>{i + 1}</b>
                  <div>
                    <h3>
                      <Link to="/uebersichten" search={task.target} className="hover:underline">
                        {task.title}
                      </Link>
                    </h3>
                    <p>{task.detail}</p>
                  </div>
                  <div className="col-start-2 sm:col-start-3 border-l border-gold pl-2 sm:pl-4">
                    <strong className="text-base tabular-nums">
                      {task.amount !== null ? euro(task.amount) : task.fallback ?? "Betrag offen"}
                    </strong>
                    <p>{task.note}</p>
                    {task.annual && <p>Jahreshochrechnung · {task.annual}</p>}
                  </div>
                </li>
              ))}
            </ol>
            {!tasks.length && (
              <p className="p-4">
                Für {site.name} ergibt sich aus den vorliegenden Daten aktuell kein konkreter Prüfpunkt.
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
                    countedUnit(1, purchase.unit) +
                    " möglich"
                  }
                />
              )}
              {primary && !missing && !purchase && (
                <p>{primary.title} · {primary.detail}</p>
              )}
              <Button variant="outline" asChild>
                <Link to="/uebersichten" search={primary?.target ?? { standort: site.id }}>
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
