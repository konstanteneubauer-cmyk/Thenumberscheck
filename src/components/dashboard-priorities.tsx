import { PriceBasis } from "@/components/price-basis";
import { comparisonNote, operand, unitPrice } from "@/lib/calculation-format";
import { decimalProduct } from "@/lib/decimal-quantity";
import { readingMillis, readingZoneSuffix } from "@/lib/reading-time";
import { formatReadingValue } from "@/lib/reading-value";
import { useState } from "react";
import { useStockClock } from "@/hooks/use-history-month";
import { useQuery } from "@tanstack/react-query";
import { CompanyLink as Link, useAdminCompanyView } from "./admin-company-view";
import { ArrowRightLeft, ClipboardList } from "lucide-react";
import { WeeklyReadingStatus } from "./weekly-reading-status";
import { weeklyReadings } from "@/lib/weekly-readings";
import { Button } from "./ui/button";
import { euro, dateLabel } from "./savings-ui";
import { loadComparisonSettings, loadReadingRange } from "@/lib/site-comparison-data";
import { readingsForMonth, settingsForMonth } from "@/lib/month-archive";
import { latestStock } from "@/lib/latest-stock";
import { coverageAt, coverageLabel, reviewDays, transferOptions } from "@/lib/stock-advice";
import { countedUnit } from "@/lib/material-unit";
import { meterUnit, savingsDay } from "@/lib/savings";
import { savingsReports, type SavingsReading } from "@/lib/savings-overview";
import { readingDetails } from "@/lib/site-history";
import {
  monthName,
  monthDay,
  type ComparisonMetric,
  type ComparisonSite,
  type Measured,
} from "@/lib/site-comparison";
import { useReadingRefresh } from "@/hooks/use-reading-refresh";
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

// Stock alerts use the five preceding months. loadReadingRange also returns
// all retained meter readings, as does the oldest query in Standortvergleich.
function historyStart(month: string) {
  return monthDay(month, -5, 1).slice(0, 7);
}

// Only the site's own pace is relevant here. Peer costs are taken from the monthly report once.
function localWarning(
  site: ComparisonSite,
  metric: ComparisonMetric,
  points: SavingsReading[],
  month: string,
) {
  const stock = metric.id !== "strom" && metric.id !== "wasser";
  // A run of spikes must not become the new baseline just because a filter
  // hides the earlier, ordinary meter readings.
  const samples = points.filter((r) => (r.material_id ?? r.reading_type) === metric.id);
  const details = readingDetails([site], samples, metric, stock).get(site.id) ?? [];
  let peak: { day: string; difference: number } | undefined;
  for (const entry of details) {
    if (!entry.day.startsWith(month)) continue;
    const warning = entry.stockWarning;
    const difference =
      warning?.kind === "rapid-drop"
        ? warning.quantity / (warning.days * warning.referenceDaily) - 1
        : entry.highUsageDifference;
    if (difference !== null && (!peak || difference >= peak.difference)) {
      peak = { day: entry.day, difference };
    }
  }
  return peak
    ? dateLabel(peak.day) +
        " · " +
        percent.format(peak.difference) +
        " zum eigenen Tagesvergleichswert"
    : "";
}

function periodLabel(month: string, period: Measured | null) {
  if (period?.newerThrough || period?.earlierFrom) return comparisonNote(period);
  if (!period || period.whole) return monthName(month);
  return dateLabel(period.from) + " – " + dateLabel(period.to);
}

function extraUsage(excess: number | null, unit: string, scale = 1) {
  if (excess === null || excess <= 0) return "";
  const amount = decimalProduct(excess, scale);
  return (
    " · " +
    (amount < 0.01
      ? operand(amount)
      : amount.toLocaleString("de-DE", { maximumFractionDigits: 2 })) +
    " " +
    countedUnit(amount, unit) +
    " Mehrverbrauch"
  );
}

// Use period totals only. Missing prices and counts are not zero-cost estimates.
function byAmount(a: { amount: number | null }, b: { amount: number | null }) {
  if (a.amount === null) return b.amount === null ? 0 : 1;
  return b.amount === null ? -1 : b.amount - a.amount;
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
  const now = useStockClock();
  const today = savingsDay(new Date(now));
  const month = today.slice(0, 7);
  const previousMonth = monthDay(month, -1, 1).slice(0, 7);
  useReadingRefresh(userId, companyId);
  const adminView = useAdminCompanyView();
  const settings = useQuery({
    queryKey: ["comparison-settings", userId, companyId, month],
    queryFn: (context) => loadComparisonSettings(companyId, companyName, context),
    refetchInterval: adminView ? 15_000 : 60_000,
  });
  const data = settings.data;
  const sites = data?.sites ?? [];
  const site = sites.find((s) => s.id === picked) ?? sites[0];
  const materials = data?.readingPlan.materials ?? [];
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
      const [stocks, points] = await Promise.all([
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
        loadReadingRange(companyId, historyStart(previousMonth), month, signal),
      ]);
      return {
        stocks: new Map(sites.map((s, i) => [s.id, stocks[i]!])),
        points,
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
  const livePoints = snapshot?.points.filter((p) => readingMillis(p.recorded_at) <= now) ?? [];
  const weekly =
    snapshot &&
    weeklyReadings(sites, data.readingPlan, { points: livePoints, stocks: snapshot.stocks }, today);
  const issues = weekly?.rows.find((entry) => entry.id === site.id)?.issues;
  const reports = snapshot ? savingsReports(data, livePoints, [month, previousMonth], today) : [];
  const candidates: Priority[] = [];
  // Keep the live weekly status independent of last month's prices, units,
  // comparison sites and readings. A new count cannot cancel an old finding.
  const periods = reports.flatMap((report) => {
    const period = settingsForMonth(data, report.month);
    const location = period.sites.find((entry) => entry.id === site.id);
    if (!location) return [];
    const points = readingsForMonth(data, report.month, livePoints);
    const ownPoints = points.filter((p) => {
      if (p.branch_id !== site.id) return false;
      const time = new Date(p.recorded_at);
      return Number.isFinite(time.getTime()) && savingsDay(time) <= today;
    });
    const frozen = !!data.closedMonths?.[report.month];
    const periodIssues = frozen
      ? weeklyReadings(
          [location],
          period.readingPlan,
          { points: ownPoints, stocks: new Map() },
          monthDay(report.month, 1, 0),
        ).rows[0]?.issues
      : issues;
    const activeMaterials = new Set(period.readingPlan.materials.map((item) => item.id));
    return [{ report, location, periodIssues, activeMaterials, ownPoints, frozen }];
  });

  // One check per site, month and metric even when both comparisons raise an alert.
  for (const { report, location, periodIssues, activeMaterials, ownPoints } of periods) {
    const prior = report.month === previousMonth;
    for (const id of ["strom", "wasser"] as const) {
      if (!prior && data.readingPlan[id] === false) continue;
      const meter = report[id];
      const row = meter.rows.find((entry) => entry.site.id === site.id);
      if (!row) continue;
      const problems =
        periodIssues?.[id].filter((issue) => issue.day.startsWith(report.month)) ?? [];
      const problem = problems.at(-1);
      if (problem) {
        const conflict = problem.kind === "conflict";
        const date = new Date(problem.time);
        const time = date.toLocaleTimeString("de-DE", {
          timeZone: "Europe/Berlin",
          hour: "2-digit",
          minute: "2-digit",
        });
        const values = problem.values.map((n) =>
          n.toLocaleString("de-DE", { maximumFractionDigits: 12 }),
        );
        candidates.push({
          key: "usage:" + id + ":" + site.id + ":" + report.month,
          title: meter.metric.label + "zähler prüfen",
          detail:
            `${location.name} · ${dateLabel(problem.day)}, ${time} Uhr${readingZoneSuffix(date)}` +
            (problems.length > 1 ? " · " + problems.length + " Auffälligkeiten im Monat" : ""),
          amount: null,
          fallback: values.join(conflict ? " und " : " → ") + " " + meterUnit[id],
          note: conflict
            ? "Widersprüchliche Zählerstände zur selben Uhrzeit."
            : "Zählerstand gesunken. Eingabe oder Zählerwechsel prüfen.",
          target: { standort: site.id, monat: report.month, bereich: id },
        });
        continue;
      }
      const warning = localWarning(location, meter.metric, ownPoints, report.month);
      const priced = row.saving !== null && row.saving > 0;
      const missingPrice = row.rate === null && (row.excess ?? 0) > 1e-9;
      const flagged = row.flaggedDifference !== null || missingPrice;
      if (!warning && !flagged && !priced) continue;
      const advice =
        id === "strom" ? "Gerätelaufzeiten prüfen." : "Zählerstand und Leitungen prüfen.";
      const comparison =
        (!prior || !priced) && row.flaggedDifference !== null
          ? percent.format(row.flaggedDifference) + " zum Filialschnitt"
          : "";
      candidates.push({
        key: "usage:" + id + ":" + site.id + ":" + report.month,
        title: meter.metric.label + "verbrauch prüfen",
        detail: [
          location.name,
          periodLabel(report.month, row.measured),
          comparison,
          warning,
          prior && !warning ? advice : "",
        ]
          .filter(Boolean)
          .join(" · "),
        amount: priced ? row.saving : null,
        note: priced
          ? prior
            ? "Geschätztes Sparpotential"
            : "Mehrkosten gegenüber " + meter.leader?.site.name
          : row.rate === null
            ? "Tarif fehlt" + extraUsage(row.excess, meter.metric.unit, meter.scale)
            : advice,
        annual:
          row.whole && row.saving !== null && row.saving > 0
            ? euro(row.saving) + " × 12 = " + euro(row.saving * 12) + " pro Jahr"
            : undefined,
        target: { standort: site.id, monat: report.month, bereich: id },
      });
    }
    for (const article of report.materials) {
      if (
        !activeMaterials.has(article.metric.id) ||
        periodIssues?.stocks.get(article.metric.id)?.startsWith(report.month)
      )
        continue;
      const row = article.rows.find((entry) => entry.site.id === site.id);
      if (!row) continue;
      const counts = prior
        ? ownPoints
        : [
            ...(data.closedMonths?.[previousMonth]?.readings ?? []).filter(
              (p) => p.branch_id === location.id && p.material_id === article.metric.id,
            ),
            ...ownPoints,
          ];
      const warning = localWarning(location, article.metric, counts, report.month);
      const priced = row.consumption !== null && row.consumption > 0;
      const missingPrice = row.rate === null && (row.excess ?? 0) > 1e-9;
      const flagged = row.flaggedDifference !== null || missingPrice || priced;
      if (!warning && !flagged) continue;
      const comparison =
        row.flaggedDifference !== null
          ? percent.format(row.flaggedDifference) + " zum Standortdurchschnitt"
          : "";
      candidates.push({
        key: "usage:" + article.metric.id + ":" + site.id + ":" + report.month,
        title: article.metric.label + " · Verbrauch prüfen",
        detail: [location.name, periodLabel(report.month, row.measured), comparison, warning]
          .filter(Boolean)
          .join(" · "),
        amount: priced ? row.consumption : null,
        note: priced
          ? "Geschätzte Mehrkosten gegenüber " + row.leader?.site.name
          : row.rate === null
            ? "Einkaufspreis fehlt" + extraUsage(row.excess, row.unit)
            : "Verbrauch noch nicht bezifferbar",
        target: { standort: site.id, monat: report.month, artikel: article.metric.id },
      });
    }
  }

  for (const metric of materials) {
    const day = issues?.stocks.get(metric.id);
    if (!day) continue;
    candidates.push({
      key: "stock-conflict:" + metric.id,
      title: metric.label + " · Bestand prüfen",
      detail: site.name + " · " + dateLabel(day),
      amount: null,
      fallback: "Widersprüchliche Zählungen",
      note: "Angaben zur selben Uhrzeit unter „Verlauf & Erfassung“ prüfen.",
      target: { standort: site.id, monat: day.slice(0, 7), artikel: metric.id },
    });
  }

  const missingItems = materials.flatMap((metric) => {
    const reading = snapshot?.stocks.get(site.id)?.get(metric.id)?.reading;
    if (
      !reading ||
      Number(reading.value) !== 0 ||
      countedUnit(1, reading.unit) !== countedUnit(1, metric.unit)
    )
      return [];
    const day = savingsDay(new Date(reading.recorded_at));
    const target = { standort: site.id, monat: day.slice(0, 7), artikel: metric.id };
    return [{ metric, reading, day, target }];
  });
  const missing = missingItems[0];
  const transfer =
    missing && snapshot
      ? transferOptions(
          sites
            .filter((s) => s.id !== site.id)
            .map((s) => ({ site: s, readings: snapshot.stocks.get(s.id) })),
          missing.metric.id,
          missing.reading,
          now,
        )
      : undefined;
  const donor = transfer?.donors[0];
  for (const { metric, reading, day, target } of missingItems) {
    candidates.push({
      key: "missing:" + site.id + ":" + metric.id,
      title: metric.label + " fehlt",
      detail: site.name + " · Bestand prüfen.",
      amount: null,
      fallback: "0 " + countedUnit(0, reading.unit),
      note: "Zuletzt gezählt am " + dateLabel(day),
      target,
    });
  }

  // Surface the same confirmed short coverage as the inventory page. A low
  // count on its own cannot predict whether a site will run out this week.
  const shortages = materials
    .flatMap((metric) => {
      const level = snapshot?.stocks.get(site.id)?.get(metric.id);
      const coverage = coverageAt(level, now);
      if (
        !level?.reading ||
        coverage === null ||
        coverage > reviewDays ||
        issues?.stocks.has(metric.id) ||
        countedUnit(1, level.reading.unit) !== countedUnit(1, metric.unit)
      )
        return [];
      return [{ metric, reading: level.reading, coverage }];
    })
    .sort((a, b) => a.coverage - b.coverage);
  for (const { metric, reading, coverage } of shortages) {
    const day = savingsDay(new Date(reading.recorded_at));
    candidates.push({
      key: "shortage:" + site.id + ":" + metric.id,
      title: metric.label + " wird knapp",
      detail: site.name + " · Zuletzt gezählt am " + dateLabel(day),
      amount: null,
      fallback:
        formatReadingValue(reading.value) + " " + countedUnit(Number(reading.value), reading.unit),
      note: coverageLabel(coverage),
      target: { standort: site.id, monat: day.slice(0, 7), artikel: metric.id },
    });
  }

  // Keep the purchase estimate for each measured month, just like usage.
  // A new price comparison can be useful before we know the quantity.
  const offers = periods.flatMap(({ report, location, activeMaterials, periodIssues, frozen }) =>
    report.materials.flatMap(({ metric, rows }) => {
      if (
        !activeMaterials.has(metric.id) ||
        (!frozen && snapshot?.stocks.get(site.id)?.get(metric.id)?.reading === null) ||
        periodIssues?.stocks.get(metric.id)?.startsWith(report.month)
      )
        return [];
      const row = rows.find((entry) => entry.site.id === site.id);
      if (
        !row?.best ||
        row.conflict ||
        row.rate === null ||
        row.delta === null ||
        row.delta <= 0 ||
        // The monthly report already prices measured consumption in its own
        // unit. Only a price tip without a saving needs today's packaging.
        (!frozen &&
          (row.purchase ?? 0) <= 0 &&
          countedUnit(1, row.unit) !== countedUnit(1, metric.unit))
      )
        return [];
      return [
        {
          metric,
          unit: row.unit,
          location,
          own: row.rate,
          other: row.best.site,
          price: row.best.rate,
          delta: row.delta,
          amount: row.purchase,
          period: row.measured,
          target: { standort: site.id, monat: report.month, artikel: metric.id },
        },
      ];
    }),
  );
  const measuredPrior = new Map(
    offers
      .filter((offer) => offer.target.monat === previousMonth && (offer.amount ?? 0) > 0)
      .map((offer) => [offer.metric.id, offer]),
  );
  function newTerms(offer: (typeof offers)[number]) {
    const prior = measuredPrior.get(offer.metric.id);
    return (
      !prior ||
      countedUnit(1, prior.unit) !== countedUnit(1, offer.unit) ||
      prior.own !== offer.own ||
      prior.price !== offer.price ||
      prior.other.id !== offer.other.id
    );
  }
  const purchases = offers
    .filter((offer) => (offer.amount ?? 0) > 0 || (offer.target.monat === month && newTerms(offer)))
    .sort(byAmount);
  // Keep the list ranked by measured savings. For its leading article the
  // comparison on the right should show changed purchasing terms immediately.
  const leading = purchases[0];
  const purchase =
    purchases.find(
      (offer) =>
        offer.target.monat === month && offer.metric.id === leading?.metric.id && newTerms(offer),
    ) ?? leading;
  for (const offer of purchases) {
    const perUnit = unitPrice(offer.delta) + " je " + countedUnit(1, offer.unit);
    candidates.push({
      key: "purchase:" + offer.metric.id + ":" + site.id + ":" + offer.target.monat,
      title: offer.metric.label + " günstiger einkaufen",
      detail:
        offer.location.name +
        " · " +
        periodLabel(offer.target.monat, offer.period) +
        " · Konditionen von " +
        offer.other.name +
        " prüfen.",
      amount: offer.amount,
      note:
        offer.amount === null
          ? perUnit + " günstiger · Menge fehlt"
          : "Einkaufsvorteil · " + perUnit,
      target: offer.target,
    });
  }

  // Keep all sites in the comparisons, but rank only the selected site's actions.
  const tasks = candidates.filter((task) => task.target.standort === site.id).sort(byAmount);
  const primary = tasks[0];
  // Follow the order of the visible comparison rows, independently of the ranking on the left.
  const comparisonTarget = missing?.target ?? purchase?.target ?? primary?.target;
  return (
    <section className="sp-page mb-6">
      {weekly && (
        <WeeklyReadingStatus
          summary={weekly}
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
            {tasks.some((task) => task.amount !== null) && (
              <div className="px-4 pt-3">
                <PriceBasis />
              </div>
            )}
            <ol
              className="px-4"
              aria-label={
                "Prüfreihenfolge für " +
                site.name +
                " · " +
                tasks.length +
                (tasks.length === 1 ? " Prüfpunkt" : " Prüfpunkte")
              }
            >
              {tasks.map((task, i) => (
                <li
                  className="grid grid-cols-[auto_minmax(0,1fr)] sm:grid-cols-[auto_minmax(0,1.3fr)_minmax(0,1fr)] items-start gap-2 sm:gap-4 border-b border-border py-4 last:border-0 [overflow-wrap:anywhere]"
                  key={task.key}
                >
                  <b
                    className={
                      "rounded-full border border-gold px-2" +
                      (i === 0 && task.amount !== null ? " bg-gold/25" : "")
                    }
                  >
                    {i + 1}
                  </b>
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
                      {task.amount !== null ? euro(task.amount) : (task.fallback ?? "Betrag offen")}
                    </strong>
                    <p>{task.note}</p>
                    {task.annual && <p>Jahreshochrechnung · {task.annual}</p>}
                  </div>
                </li>
              ))}
            </ol>
            {!tasks.length && (
              <p className="p-4">
                Für {site.name} ergibt sich aus den vorliegenden Daten aktuell kein konkreter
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
              {missing && transfer && (
                <ComparisonRow
                  target={missing.target}
                  title={"Bestand " + missing.metric.label}
                  site={site.name}
                  value={"0 " + countedUnit(0, missing.reading.unit)}
                  peer={donor?.site.name ?? "Weitere Standorte"}
                  peerValue={
                    donor
                      ? formatReadingValue(donor.reading.value) +
                        " " +
                        countedUnit(Number(donor.reading.value), donor.reading.unit)
                      : transfer.note
                  }
                  note={
                    donor
                      ? "Gezählt am " +
                        dateLabel(savingsDay(new Date(donor.reading.recorded_at))) +
                        " · Eigenbedarf prüfen."
                      : undefined
                  }
                />
              )}
              {purchase && (
                <ComparisonRow
                  target={purchase.target}
                  title={"Preis " + purchase.metric.label}
                  site={purchase.location.name}
                  value={unitPrice(purchase.own) + " netto"}
                  peer={purchase.other.name}
                  peerValue={unitPrice(purchase.price) + " netto"}
                  note={
                    (purchase.target.monat === month
                      ? ""
                      : monthName(purchase.target.monat) + " · ") +
                    unitPrice(purchase.delta) +
                    " je " +
                    countedUnit(1, purchase.unit) +
                    " möglich"
                  }
                />
              )}
              {primary && !missing && !purchase && (
                <p>
                  {primary.title} · {primary.detail}
                </p>
              )}
              <Button variant="outline" asChild>
                <Link to="/uebersichten" search={comparisonTarget ?? { standort: site.id }}>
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
  target,
  title,
  site,
  value,
  peer,
  peerValue,
  note,
}: {
  target: ComparisonTarget;
  title: string;
  site: string;
  value: string;
  peer: string;
  peerValue: string;
  note: string | undefined;
}) {
  return (
    <div className="grid grid-cols-[1.15fr_1fr_1fr] items-center gap-2 border-b border-border py-3 [overflow-wrap:anywhere]">
      <h3>
        <Link to="/uebersichten" search={target} className="hover:underline">
          {title}
        </Link>
      </h3>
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
