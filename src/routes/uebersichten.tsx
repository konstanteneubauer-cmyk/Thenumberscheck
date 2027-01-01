import { recordsAtSite } from "@/lib/cleaning-sites";
import { readingZoneSuffix } from "@/lib/reading-time";
import { PriceBasis } from "@/components/price-basis";
import { formatReadingValue } from "@/lib/reading-value";
import { PeriodDropdowns } from "@/components/period-dropdowns";
import { RegionPicker, RegionalMeter, RegionalPrices } from "@/components/regional-comparison";
import { countedUnit, materialPriceUnit } from "@/lib/material-unit";
import { comparisonNote, operand } from "@/lib/calculation-format";
import { branchPrice, sitePrice } from "@/lib/utility-prices";
import { MonthlyExcess } from "@/components/monthly-excess";
import { MouseHint } from "@/components/ui/tooltip";
import { CompanySignature } from "@/components/company-signature";
import { useReadingRefresh } from "@/hooks/use-reading-refresh";
import { useEffect, useState } from "react";
import { useQueries, useQuery } from "@tanstack/react-query";
import { createFileRoute, redirect } from "@tanstack/react-router";
import { CompanyLink as Link, comparisonSearch, type ComparisonSearch, type CompanyScope } from "@/components/admin-company-view";
import { Calendar, ChevronDown } from "lucide-react";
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
import { useHistoryMonth } from "@/hooks/use-history-month";
import { pointsForMonth, settingsForMonth } from "@/lib/month-archive";
import { firstHistoryMonth } from "@/lib/history-window";
import { priorMeterReadings } from "@/lib/meter-baseline";
import {
  countedBasis,
  materialDifference,
  monthDay,
  monthName,
  monthOptions,
  type ComparisonMetric,
  type ComparisonSite,
  type Sample,
} from "@/lib/site-comparison";
import {
  type ReadingDetail,
  historyMonths,
  meterMonth,
  readingDetails,
  stockMonthLevels,
} from "@/lib/site-history";
import { loadComparisonSettings, loadComparisonReadings } from "@/lib/site-comparison-data";

export const Route = createFileRoute("/uebersichten")({
  ssr: false,
  validateSearch: comparisonSearch,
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

// Even a single litre and a small signed deviation must remain distinguishable from zero.
const smallPercent = new Intl.NumberFormat("de-DE", {
  style: "percent",
  maximumSignificantDigits: 1,
  signDisplay: "exceptZero",
});
const percent = new Intl.NumberFormat("de-DE", {
  style: "percent",
  maximumFractionDigits: 1,
  signDisplay: "exceptZero",
});
function deviation(value: number) {
  return (Math.abs(value) < 0.0005 ? smallPercent : percent).format(value);
}
const unsignedPercent = new Intl.NumberFormat("de-DE", {
  style: "percent",
  maximumFractionDigits: 1,
});
const readingDate = new Intl.DateTimeFormat("de-DE", {
  dateStyle: "medium",
  timeZone: "Europe/Berlin",
});
const readingTime = new Intl.DateTimeFormat("de-DE", {
  timeStyle: "short",
  timeZone: "Europe/Berlin",
});
const valueWithUnit = (n: number, unit: string) =>
  formatReadingValue(n) + " " + countedUnit(n, unit);
const refreshMs = 15_000;
const highUsageHint = "hoher Verbrauch, bitte prüfen";

function stockHint(detail?: ReadingDetail) {
  if (!detail?.stockWarning) return undefined;
  const { entry, stockWarning: warning } = detail;
  const date = readingDate.format(new Date(entry.recorded_at));
  if (warning.kind === "conflict") {
    return (
      <div className="comparison-calculation">
        <h3>Widersprüchliche Zählungen</h3>
        <section>
          Bitte die unterschiedlichen Bestände vom {date} zur selben Uhrzeit prüfen.
        </section>
      </div>
    );
  }
  if (warning.kind === "empty") {
    return (
      <div className="comparison-calculation">
        <h3>Kein Bestand</h3>
        <section>
          <b>Zählung am {date}</b>
          <div>{valueWithUnit(0, entry.unit)}</div>
        </section>
        <footer>
          Bestand prüfen
          <strong>Kann ein anderer Standort aushelfen?</strong>
        </footer>
      </div>
    );
  }
  const { days, quantity, referenceDaily } = warning;
  const reference = referenceDaily * days;
  const amount = (n: number) => operand(n) + " " + countedUnit(n, entry.unit);
  return (
    <div className="comparison-calculation">
      <h3>Schneller Bestandsrückgang</h3>
      <section>
        <b>
          Zählung am {date} · Rückgang in {operand(days)} Tagen
        </b>
        <div>
          {amount(entry.value + quantity)} − {amount(entry.value)} = {amount(quantity)}
        </div>
      </section>
      <section>
        <b>Höchster üblicher Rückgang auf {operand(days)} Tage umgerechnet</b>
        <div>≈ {amount(reference)}</div>
        <div>
          ({operand(quantity)} − {operand(reference)}) ÷ {operand(reference)} × 100 % ≈{" "}
          {unsignedPercent.format(quantity / reference - 1)}
        </div>
      </section>
      <footer>
        Zählung und Lagerbewegungen prüfen
        <strong>
          Der Bestand sank {unsignedPercent.format(quantity / reference - 1)} schneller als üblich.
        </strong>
      </footer>
    </div>
  );
}

function Choice({
  label,
  value,
  options,
  onChange,
  displayValue,
}: {
  label: string;
  value: string;
  options: { id: string; label: string }[];
  onChange: (value: string) => void;
  displayValue?: string | undefined;
}) {
  return (
    <Select value={value} onValueChange={onChange}>
      <SelectTrigger aria-label={label} className="branch-select-trigger">
        <SelectValue placeholder={label}>{displayValue}</SelectValue>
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

// Keep earlier sites and retired materials selectable when several months are shown.
// Use the most recent label only for the selector. Each calculation has its own scope.
function distinctById<T extends { id: string }>(items: T[]) {
  return [...new Map(items.map((item) => [item.id, item])).values()];
}

function Standortvergleich() {
  const { access } = Route.useRouteContext();
  const target = Route.useSearch();
  return <ComparisonView access={access} target={target} />;
}

export function ComparisonView({ access, target }: { access: CompanyScope; target: ComparisonSearch }) {
  useReadingRefresh(access.userId, access.companyId);
  const current = useHistoryMonth();
  const floor = firstHistoryMonth(current);
  const openingMonth = monthDay(floor, -1, 1).slice(0, 7);
  const previous = monthDay(current, -1, 1).slice(0, 7);
  const [requestedMonth, setMonth] = useState(target.monat?.slice(5) ?? "all");
  const [requestedYear, setYear] = useState(target.monat?.slice(0, 4) ?? "all");
  const [requestedCategory, setCategory] = useState<"strom" | "wasser" | "material">(
    target.artikel ? "material" : (target.bereich ?? "strom"),
  );
  const [pickedMaterial, setMaterial] = useState(target.artikel ?? "");
  const [region, setRegion] = useState<string | null>(null);
  const [regionMonth, setRegionMonth] = useState("");
  const [drill, setDrill] = useState<{ site: string; month: string; metric: string } | null>(null);
  // The very first save enables the readings queries. The grid can unmount
  // while they load, so remember expanded sites above the loading boundary.
  const [expanded, setExpanded] = useState<Set<string>>(() => new Set());
  const scope = [access.userId, access.companyId];
  const settings = useQuery({
    queryKey: ["comparison-settings", ...scope, current],
    queryFn: (context) => loadComparisonSettings(access.companyId, access.companyName, context),
    refetchInterval: refreshMs,
  });
  const data = settings.data;
  const earliest = data?.earliest;
  const firstOption = earliest && earliest < previous ? earliest : previous;
  const months = monthOptions(current, firstOption < floor ? floor : firstOption);
  // A deep link or a still-open filter may refer to a month which just expired.
  const available = months.some(
    ({ id }) =>
      (requestedYear === "all" || id.startsWith(requestedYear + "-")) &&
      (requestedMonth === "all" || id.slice(5) === requestedMonth),
  );
  const year = available ? requestedYear : "all";
  const pickedMonth = available ? requestedMonth : "all";
  const allMonths = pickedMonth === "all";

  const periods = months.map(({ id }) => id);
  const visibleMonths = periods
    .filter(
      (p) =>
        (year === "all" || p.startsWith(year + "-")) && (allMonths || p.slice(5) === pickedMonth),
    )
    .reverse();
  const visibleSettings = data ? visibleMonths.map((month) => settingsForMonth(data, month)) : [];
  const availableMeters = (["strom", "wasser"] as const).filter((key) =>
    visibleSettings.some((s) => s.sites.some((site) => recordsAtSite(site, key))),
  );
  const category =
    requestedCategory === "material" || availableMeters.some((key) => key === requestedCategory)
      ? requestedCategory
      : (availableMeters[0] ?? "material");
  const isStock = category === "material";
  const regionalMonths = periods.filter(
    (month) => data && settingsForMonth(data, month).regions?.length,
  );
  const hasRegions = regionalMonths.length > 0;
  const hasSites = periods.some((month) => data && settingsForMonth(data, month).sites.length);
  const regional = hasRegions && region !== null;
  // Default price examples to today's prices, unless a specific period was requested.
  const preferredMonth =
    isStock && allMonths && visibleMonths.includes(current)
      ? current
      : allMonths && visibleMonths.includes(previous) && earliest !== current
        ? previous
        : (visibleMonths.at(-1) ?? current);
  // A new region may not yet exist in the last closed month. Keep explicit
  // month/year selections intact and only fall back within the visible range.
  const defaultMonth =
    allMonths && !regionalMonths.includes(preferredMonth)
      ? (regionalMonths.find((month) => visibleMonths.includes(month)) ?? preferredMonth)
      : preferredMonth;
  const period = regional && periods.includes(regionMonth) ? regionMonth : defaultMonth;
  const regionSettings = data && settingsForMonth(data, period);
  const regions = regionSettings?.regions ?? [];
  const focus = regions.find((r) => r.name === region)?.name ?? "";
  const selection = regional && regionSettings ? [regionSettings] : visibleSettings;
  const sites = distinctById(
    selection.flatMap((entry) => entry.sites.filter((site) => recordsAtSite(site, category))),
  );
  const metrics = distinctById(selection.flatMap((entry) => entry.metrics));
  const materials = metrics.filter((m) => m.id !== "strom" && m.id !== "wasser");
  const metric = isStock
    ? pickedMaterial
      ? materials.find((m) => m.id === pickedMaterial)
      : materials[0]
    : metrics.find((m) => m.id === category);
  // Live queries supply the open month and its baseline only. A closing sample in a
  // legacy snapshot can share its ID with a subsequently corrected live reading.
  const liveMonths = data?.metrics.some((m) => m.id === metric?.id)
    ? (regional ? [period] : visibleMonths).filter(
        (m) => !data.closedMonths?.[m] && (!data.currentMonth || m >= data.currentMonth),
      )
    : [];
  const allLive = liveMonths.length === visibleMonths.length && !regional;
  const baselineMonths = !liveMonths.length
    ? []
    : year === "all" && allMonths && allLive
      ? [openingMonth]
      : !isStock
        ? periods.filter((p) => p >= liveMonths[0]! && p <= liveMonths.at(-1)!)
        : liveMonths
            .flatMap((p) => [
              ...historyMonths(p).slice(0, -1),
              ...historyMonths(monthDay(p, -3, 1).slice(0, 7)),
            ])
            .filter((p) => p >= openingMonth);
  const queryMonths = regional
    ? isStock || !liveMonths.length
      ? []
      : [period, monthDay(period, -1, 1).slice(0, 7)]
    : [...new Set([...liveMonths, ...baselineMonths])];
  const oldest = queryMonths.filter((p) => earliest && p >= earliest).sort()[0];
  const readings = useQueries({
    queries: queryMonths.map((period) => {
      const includeEarlier = !isStock && period === oldest;
      return {
        queryKey: ["comparison-readings", ...scope, period, metric?.id, includeEarlier],
        queryFn: ({ signal }: { signal: AbortSignal }) =>
          loadComparisonReadings(access.companyId, period, metric!.id, signal, includeEarlier),
        enabled: !!metric && sites.length > 0 && !!earliest && period >= earliest,
        refetchInterval: refreshMs,
        refetchOnWindowFocus: "always" as const,
        refetchOnReconnect: "always" as const,
      };
    }),
  });
  // Keep the latest prior reading per meter even across gaps. Adjacent
  // queries can contain the same opening/closing reading.
  const windows = new Map(queryMonths.map((month, i) => [month, readings[i]?.data ?? []]));
  const meterSamples = isStock ? [] : [...windows.values()].flat();
  const samplesFor = (month: string) => {
    const opening = isStock
      ? (windows.get(monthDay(month, -1, 1).slice(0, 7)) ?? [])
      : priorMeterReadings(meterSamples, month);
    const points = [...opening, ...(windows.get(month) ?? [])];
    return [...new Map(points.map((point) => [point.id, point])).values()];
  };
  const active = readings.filter((_, i) => earliest && queryMonths[i]! >= earliest);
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
      ) : !data ? (
        <p role="status">Standorte werden geladen …</p>
      ) : !hasSites ? (
        <section className="report-panel">
          <h2>
            {data.cleaning ? "Noch kein eigenes Lager oder Büro zum Vergleichen" : "Ersten Standort anlegen"}
          </h2>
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
                ] as const
              )
                .filter(([id]) => availableMeters.some((m) => m === id))
                .map(([id, label]) => (
                  <button
                    key={id}
                    type="button"
                    aria-pressed={category === id}
                    onClick={() => setCategory(id)}
                  >
                    {label}
                  </button>
                ))}
              {materials.length > 0 ? (
                <Choice
                  label="Betriebsmittel"
                  value={isStock && metric ? metric.id : ""}
                  displayValue={isStock && metric ? "Betriebsmittel · " + metric.label : undefined}
                  options={materials}
                  onChange={(id) => {
                    setMaterial(id);
                    setCategory("material");
                  }}
                />
              ) : (
                <button
                  type="button"
                  aria-pressed={isStock}
                  onClick={() => setCategory("material")}
                >
                  Betriebsmittel
                </button>
              )}
            </div>
            {regional ? (
              <PeriodDropdowns
                periods={periods}
                month={period.slice(5)}
                year={period.slice(0, 4)}
                onChange={(m, y) => setRegionMonth(y + "-" + m)}
              />
            ) : (
              <PeriodDropdowns
                periods={periods}
                month={pickedMonth}
                year={year}
                allowAll
                onChange={(m, y) => {
                  setMonth(m);
                  setYear(y);
                }}
              />
            )}
            {hasRegions && (
              <RegionPicker
                regions={regions}
                value={regional ? focus : null}
                onChange={(name) => {
                  if (!regional) setRegionMonth(defaultMonth);
                  setDrill(null);
                  setRegion(name);
                }}
              />
            )}
          </div>
          {metric && !(regional && isStock) && <PriceBasis />}
          {regional &&
            regions.length > 0 &&
            sites.length > regions.reduce((n, r) => n + r.sites.length, 0) && (
              <p className="regional-note">
                Standorte ohne Regionszuordnung sehen Sie nur unter „Alle Standorte“.
              </p>
            )}
          {regional && !regions.length ? (
            <p className="regional-note">In diesem Monat sind keine Regionen hinterlegt.</p>
          ) : !sites.length ? (
            <p>Für diesen Zeitraum sind keine Standorte hinterlegt.</p>
          ) : !metric ? (
            <p>
              {materials.length
                ? "Das gewählte Betriebsmittel ist für diesen Zeitraum nicht hinterlegt."
                : "Keine Betriebsmittel hinterlegt."}
            </p>
          ) : regional && isStock ? (
            regionSettings?.readingPlan?.materials.some((item) => item.id === metric.id) ? (
              <RegionalPrices
                key={metric.id}
                regions={regions}
                focus={focus}
                metric={metric}
                closedMonth={data.closedMonths?.[period] ? period : undefined}
              />
            ) : (
              <p className="regional-note">
                {metric.label} ist deaktiviert. Frühere Zählungen finden Sie unter „Alle Standorte“.
              </p>
            )
          ) : !regional && !visibleMonths.length ? (
            <p>Für diese Auswahl sind keine Monate vorhanden.</p>
          ) : active.some((query) => query.isError) ? (
            <LoadError retry={() => active.forEach((query) => void query.refetch())} />
          ) : active.some((query) => query.isPending) ? (
            <p role="status">Ablesungen werden verglichen …</p>
          ) : regional ? (
            <RegionalMeter
              regions={regions}
              focus={focus}
              month={period}
              metric={metric}
              samples={pointsForMonth(data, period, samplesFor(period), metric.id)}
              prices={regionSettings?.prices}
              onFocus={setRegion}
              onHistory={(site) => {
                setDrill({ site, month: period, metric: metric.id });
                setMonth(period.slice(5));
                setYear(period.slice(0, 4));
                setRegion(null);
              }}
            />
          ) : (
            <HistoryGrid
              key={access.companyId + ":" + metric.id}
              expanded={expanded}
              onExpand={(key, open) => {
                setExpanded((old) => {
                  if (old.has(key) === open) return old;
                  const next = new Set(old);
                  if (open) next.add(key);
                  else next.delete(key);
                  return next;
                });
              }}
              targetSite={
                drill?.month === year + "-" + pickedMonth && drill.metric === metric.id
                  ? drill.site
                  : year + "-" + pickedMonth === target.monat &&
                      (isStock ? metric.id === target.artikel : category === target.bereich)
                    ? target.standort
                    : undefined
              }
              settings={data}
              sites={sites}
              metric={metric}
              isStock={isStock}
              allMonths={allMonths && year === "all"}
              periods={visibleMonths}
              liveSamples={new Map(queryMonths.map((m) => [m, samplesFor(m)]))}
            />
          )}
        </>
      )}
    </AppShell>
  );
}

const monthFormatter = new Intl.DateTimeFormat("de-DE", { month: "long", timeZone: "UTC" });
const fullMonth = (month: string) => monthFormatter.format(new Date(month + "-15T12:00:00Z"));

function HistoryGrid({
  expanded,
  onExpand,
  targetSite,
  settings,
  sites,
  metric,
  isStock,
  allMonths,
  periods,
  liveSamples,
}: {
  expanded: Set<string>;
  onExpand: (key: string, open: boolean) => void;
  targetSite?: string | undefined;
  settings: Awaited<ReturnType<typeof loadComparisonSettings>>;
  sites: ComparisonSite[];
  metric: ComparisonMetric;
  isStock: boolean;
  allMonths: boolean;
  periods: string[];
  liveSamples: Map<string, Sample[]>;
}) {
  useEffect(() => {
    if (!targetSite) return;
    const card = document.getElementById("vergleich-" + targetSite);
    if (card instanceof HTMLDetailsElement) {
      card.open = true;
      (card.querySelector(".monthly-excess") ?? card).scrollIntoView?.({ block: "center" });
    }
  }, [targetSite]);
  // Include earlier normal inventory declines from the same immutable
  // history as the close, even when only the current month is selected.
  const counted =
    isStock && settings.currentMonth && liveSamples.has(settings.currentMonth)
      ? pointsForMonth(settings, monthDay(settings.currentMonth, -1, 1).slice(0, 7), [], metric.id)
      : [];
  const liveDetails = readingDetails(
    settings.sites,
    [...counted, ...[...liveSamples.values()].flat()],
    metric,
    isStock,
  );
  const history = periods.map((month) => {
    const context = settingsForMonth(settings, month);
    const measure = context.metrics.find((m) => m.id === metric.id);
    if (!measure) return;
    const points = pointsForMonth(settings, month, liveSamples.get(month) ?? [], metric.id);
    return {
      metric: measure,
      sites: new Map(
        context.sites.filter((site) => recordsAtSite(site, metric.id)).map((s) => [s.id, s]),
      ),
      prices: context.prices,
      comparisons: meterMonth(context.sites, points, month, measure),
      stock: isStock ? stockMonthLevels(points, month) : undefined,
      details:
        liveSamples.has(month) && !settings.closedMonths?.[month]
          ? liveDetails
          : readingDetails(context.sites, points, measure, isStock),
    };
  });
  const lastPeriod = periods.at(-1)!;
  const closingDay = monthDay(lastPeriod, 1, 1);
  const isWater = metric.id === "wasser";
  const scale = isWater ? 1000 : 1;
  const basis = metric.basis.label;
  const mixedBasis = history.some((h) => h && h.metric.basis.label !== basis);
  type MonthRow = NonNullable<ReturnType<ReturnType<typeof meterMonth>["get"]>>;
  const contributionTerms = (
    referenceTotals: NonNullable<MonthRow["referenceTotals"]>,
    site: ComparisonSite,
  ) =>
    [...referenceTotals.contributors]
      .sort(
        (a, b) =>
          Number(b.id === site.id) - Number(a.id === site.id) || a.name.localeCompare(b.name, "de"),
      )
      .map(({ amount }) => operand(amount / scale));
  const explainPercent = (
    month: string,
    site: ComparisonSite,
    row: MonthRow | undefined,
    measure: ComparisonMetric,
  ) => {
    const basis = measure.basis.label;
    if (!row?.measured || row.difference === null || !row.referenceTotals) return undefined;
    const { difference, measured, referenceTotals } = row;
    const unit = isWater ? "m³" : measured.first.unit;
    const referenceUnit = unit + " pro " + basis;
    const ratioText = (amount: number, size: number) =>
      operand(amount) +
      " " +
      countedUnit(amount, unit) +
      " ÷ " +
      operand(size) +
      " " +
      countedBasis(basis, size);
    const shownRate = (rate: number) =>
      (rate === Number(rate.toPrecision(12)) ? "= " : "≈ ") + operand(rate) + " " + referenceUnit;

    const total = referenceTotals.amount / scale;
    const areaOrCapacity = basis === "m²" ? "Gesamtfläche" : "Gesamtkapazität";
    const own = measured.amount / scale;
    const compared = referenceTotals.contributors.length;
    const contributions = "(" + contributionTerms(referenceTotals, site).join(" + ") + ")";
    const size = operand(referenceTotals.size);
    const index = (1 + difference) * 100;
    const indexText = operand(index) + " %";
    const deviationSign = Math.abs(index - Number(index.toFixed(1))) < 1e-12 ? "=" : "≈";
    return (
      <div className="comparison-calculation">
        <h3>{fullMonth(month)}</h3>
        <section>
          <b>
            {site.name} · {measure.label} pro {basis}
          </b>
          <div>
            {ratioText(own, row.size)} {shownRate(own / row.size)}
          </div>
        </section>
        <section>
          <b>Durchschnitt der {compared} Standorte</b>
          <div>
            {contributions} {unit} ÷ {size} {countedBasis(basis, referenceTotals.size)}{" "}
            {areaOrCapacity} {shownRate(total / referenceTotals.size)}
          </div>
        </section>
        <section>
          <b>{site.name} im Vergleich</b>
          <div>
            {operand(own / row.size)} ÷ ({contributions} ÷ {size}) × 100 % ≈ {indexText}
          </div>
        </section>
        <footer>
          Abweichung vom Durchschnitt
          <strong>
            {indexText} − 100 % {deviationSign} {deviation(difference)}
          </strong>
        </footer>
      </div>
    );
  };
  const columnTitle = mixedBasis
    ? metric.label + " · Abweichung vom Standortdurchschnitt"
    : isStock
      ? "Geschätzter Verbrauch pro " + basis + " · Abweichung vom Standortdurchschnitt"
      : `Abweichung zum Filialschnitt · ${metric.label} pro ${metric.basis.label}`;
  return (
    <section className="site-history" aria-label="Standortverlauf">
      <div className="site-history-head">
        <h2>{columnTitle}</h2>
        <span>
          {monthName(periods[0]!)}
          {periods.length > 1 && " bis " + monthName(lastPeriod)}
        </span>
      </div>
      {sites.map((site) => {
        const rows = history.map((h) => h?.comparisons.get(site.id));
        const latestDetails = liveDetails.get(site.id) ?? [];
        // Preserve the boundary row in its own table for the reading-to-reading warning.
        const readingPeriods =
          allMonths && !isStock && latestDetails.some(({ day }) => day === closingDay)
            ? [...periods, closingDay.slice(0, 7)]
            : periods;
        return (
          <details
            id={"vergleich-" + site.id}
            open={expanded.has(metric.id + ":" + site.id)}
            onToggle={(event) => onExpand(metric.id + ":" + site.id, event.currentTarget.open)}
            className="site-history-card"
            key={site.id}
            aria-label={site.name}
          >
            <summary>
              <span className="site-history-name">
                <strong>{site.name}</strong>
                <span className="site-history-comparison-label">
                  <span className="site-history-divider" aria-hidden="true" />
                  {metric.label}{" "}
                  {isStock
                    ? "im Bestandsvergleich"
                    : mixedBasis
                      ? "im Standortvergleich"
                      : `pro ${basis} im Standortvergleich`}
                </span>
              </span>
              <span
                className="site-history-months"
                style={{ gridRowEnd: `span ${Math.ceil(periods.length / 3)}` }}
              >
                {periods.map((month, i) => {
                  const row = rows[i];
                  const value = row?.difference;
                  const context = history[i];
                  const siteDetails = context?.details.get(site.id) ?? [];
                  const balance = context?.stock?.stocks.get(site.id)?.value;
                  const conflict = context?.stock?.conflicts.has(site.id);
                  const warningKind = conflict
                    ? "conflict"
                    : balance === 0
                      ? "empty"
                      : "rapid-drop";
                  const warning = isStock
                    ? siteDetails
                        .filter(
                          ({ day, stockWarning }) =>
                            day.slice(0, 7) === month && stockWarning?.kind === warningKind,
                        )
                        .at(-1)
                    : undefined;
                  const formula =
                    context &&
                    explainPercent(month, context.sites.get(site.id) ?? site, row, context.metric);
                  const calculation = isStock ? (
                    <div className="max-h-[min(75dvh,var(--radix-tooltip-content-available-height))] overflow-auto">
                      {formula ?? (
                        <div className="comparison-calculation pb-3">
                          <h3>{fullMonth(month)}</h3>
                          <div>{row?.reason || "Kein Vergleich für diesen Zeitraum möglich."}</div>
                        </div>
                      )}
                      {stockHint(warning)}
                    </div>
                  ) : (
                    (formula ?? row?.reason)
                  );
                  const flagged = value != null && value >= materialDifference - 1e-12;
                  return (
                    <span key={month}>
                      <span>
                        {periods[0]?.slice(0, 4) === lastPeriod.slice(0, 4)
                          ? fullMonth(month)
                          : monthName(month)}
                      </span>
                      <MouseHint content={calculation} toggleOnPress>
                        <strong
                          className={flagged || warning ? "is-high" : ""}
                          aria-label={
                            conflict
                              ? "Widersprüchliche Zählungen prüfen"
                              : value == null
                                ? "Nicht vergleichbar"
                                : undefined
                          }
                        >
                          {conflict ? "Prüfen" : value == null ? "–" : deviation(value)}
                        </strong>
                      </MouseHint>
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
              <div className="site-history-method">
                <div className="site-history-tables">
                  {readingPeriods.map((month, i) => {
                    const comparison = rows[i];
                    const context = history[i];
                    const measure = context?.metric ?? metric;
                    const unit = isWater ? "m³" : measure.unit;
                    const siteDetails =
                      i < history.length ? (context?.details.get(site.id) ?? []) : latestDetails;
                    const monthUnit = isStock
                      ? materialPriceUnit(measure, comparison?.measured?.first.unit ?? unit)
                      : unit;
                    const tariff =
                      monthUnit === measure.unit ? measure.tariff : measure.pastPrices?.[monthUnit];
                    const entries = siteDetails.filter(
                      ({ day }) =>
                        day.slice(0, 7) === month && (month <= lastPeriod || day === closingDay),
                    );
                    return (
                      <div className="site-history-scroll" key={month}>
                        <table className="site-history-table">
                          <caption>
                            <span className="site-history-month-title">
                              <Calendar aria-hidden="true" />
                              {monthName(month)}
                            </span>
                          </caption>
                          <colgroup>
                            <col span={4} className="site-history-paired-column" />
                            <col />
                          </colgroup>
                          <thead>
                            {(comparison?.measured?.newerThrough ||
                              comparison?.measured?.earlierFrom) && (
                              <tr>
                                <td colSpan={5}>{comparisonNote(comparison.measured)}</td>
                              </tr>
                            )}
                            {comparison?.costPeers && comparison.measured && (
                              <tr>
                                <td colSpan={5}>
                                  <MonthlyExcess
                                    consumptionLabel={
                                      isStock
                                        ? "Verbrauch " + measure.label + " ·"
                                        : metric.id === "wasser"
                                          ? "Wasserverbrauch"
                                          : "Stromverbrauch"
                                    }
                                    monthLabel={fullMonth(month)}
                                    price={
                                      isStock
                                        ? branchPrice(tariff, site.id)
                                        : sitePrice(context?.prices, measure.id, site.id)
                                    }
                                    isMaterial={isStock}
                                    unit={monthUnit}
                                    actual={comparison.measured.amount / scale}
                                    basis={measure.basis.label}
                                    site={context?.sites.get(site.id) ?? site}
                                    peers={comparison.costPeers}
                                    scale={scale}
                                    size={comparison.size}
                                  />
                                </td>
                              </tr>
                            )}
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
                              <th scope="col">
                                <span className="site-history-cell">
                                  {isStock
                                    ? "Verbrauch seit letzter Zählung"
                                    : "Verbrauch zur letzten Ablesung"}
                                </span>
                              </th>
                            </tr>
                          </thead>
                          <tbody>
                            {entries.length === 0 && (
                              <tr>
                                <td colSpan={5}>Keine Ablesungen</td>
                              </tr>
                            )}
                            {entries.map((detail) => {
                              const {
                                entry,
                                amount,
                                highUsageDays,
                                highUsageDifference,
                                meterWarning,
                                stockWarning,
                                stockChange,
                              } = detail;
                              const date = new Date(entry.recorded_at);
                              return (
                                <MouseHint
                                  key={entry.id}
                                  toggleOnPress
                                  content={
                                    meterWarning ??
                                    stockHint(detail) ??
                                    (highUsageDays !== null ? highUsageHint : undefined)
                                  }
                                >
                                  <tr
                                    className={
                                      meterWarning || highUsageDays !== null || stockWarning
                                        ? "site-history-high-usage"
                                        : undefined
                                    }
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
                                        {readingZoneSuffix(date)}
                                      </span>
                                    </td>
                                    <td>
                                      <span className="site-history-cell">
                                        {formatReadingValue(entry.value)}
                                      </span>
                                    </td>
                                    <td>
                                      <span className="site-history-cell">
                                        {countedUnit(Number(entry.value), entry.unit)}
                                      </span>
                                    </td>
                                    {isStock ? (
                                      <td
                                        className={
                                          stockWarning ? "site-history-high-amount" : undefined
                                        }
                                      >
                                        <span className="site-history-cell">
                                          {stockChange == null
                                            ? stockWarning?.kind === "conflict"
                                              ? "Prüfen"
                                              : "–"
                                            : stockChange > 0
                                              ? "Zugang +" + valueWithUnit(stockChange, entry.unit)
                                              : valueWithUnit(Math.abs(stockChange), entry.unit)}
                                          {stockWarning?.kind === "rapid-drop" && (
                                            <small className="block">
                                              {percent.format(
                                                stockWarning.quantity /
                                                  (stockWarning.days *
                                                    stockWarning.referenceDaily) -
                                                  1,
                                              )}
                                            </small>
                                          )}
                                        </span>
                                      </td>
                                    ) : (
                                      <>
                                        <td
                                          className={
                                            highUsageDays !== null
                                              ? "site-history-high-amount"
                                              : undefined
                                          }
                                        >
                                          <span className="site-history-cell">
                                            {meterWarning
                                              ? "Prüfen"
                                              : amount === null
                                                ? "–"
                                                : valueWithUnit(amount, unit)}
                                            {highUsageDifference !== null && (
                                              <small className="block">
                                                {percent.format(highUsageDifference)}
                                              </small>
                                            )}
                                          </span>
                                        </td>
                                      </>
                                    )}
                                  </tr>
                                </MouseHint>
                              );
                            })}
                          </tbody>
                        </table>
                      </div>
                    );
                  })}
                </div>
              </div>
            </div>
          </details>
        );
      })}
    </section>
  );
}
