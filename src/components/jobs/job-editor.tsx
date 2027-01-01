import { BranchSelect } from "@/components/branch-select";
import { useId, useRef, useState, type FormEvent, type ReactNode } from "react";
import { Link } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import {
  Calculator,
  ChevronLeft,
  ChevronRight,
  House,
  Package,
  Plus,
  Save,
  Trash2,
  TriangleAlert,
  UsersRound,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { WorkHoursNotice } from "./work-hours-notice";
import { fetchWorkHourWarnings, knownDayWarnings, type WorkHoursDraft } from "@/lib/job-work-hours";
import { fetchJobs } from "@/hooks/use-jobs";
import { monthDay, monthName } from "@/lib/site-comparison";
import { loadCompanySetup } from "@/lib/company-setup";
import {
  calculateRate,
  selectedCalendarSites,
  selectedMonthDays,
  expenseLabels,
  displayDay,
  firstSeriesDay,
  seriesMonthVisits,
  seriesDays,
  hoursLabel,
  type SeriesRule,
  stateNames,
  coveredBySeries,
  weekdays,
  type PayrollCalendar,
  lineCost,
  money,
  parseNumber,
  summarize,
  type Estimate,
  type Expense,
  type Job,
  type JobAction,
  type JobData,
  type WorkHourWarning,
  type OrderSchedule,
} from "@/lib/jobs";
import "./job-editor.css";

type Props = {
  data: JobData;
  job: Job | null;
  mode: "plan" | "actual";
  date: string;
  today: string;
  save: (action: JobAction) => Promise<JobData>;
  order?: OrderSchedule | undefined;
  onClose: (saved?: Job, warnings?: WorkHourWarning[], changedOrder?: string) => void;
};

type Person = { flat?: boolean; id: string; name: string; role: string; rate: number | null };
type Shift = { key: string; employeeId: string; hours: string };
type Cost = {
  key: string;
  kind: Expense["kind"];
  name: string;
  quantity: string;
  price: string;
  priceHint?: string;
};
const amount = (n: number) => String(n).replace(".", ",");
const emptyShift = (): Shift => ({ key: crypto.randomUUID(), employeeId: "", hours: "" });

function team(data: JobData, job: Job | null, calendar: PayrollCalendar | undefined, site: string) {
  const people = new Map<string, Person>();
  for (const employee of data.employees) {
    if (employee.archived) continue;
    const rate =
      employee.pay?.mode === "gross"
        ? (calculateRate(employee.pay, calendar, site)?.rate ?? null)
        : employee.pay?.mode === "flat"
          ? null
          : employee.rate;
    people.set(employee.id, { ...employee, rate });
  }
  // Existing staff, including archived people, keep the rate and name on the saved job.
  for (const entry of [...(job?.plan.labor ?? []), ...(job?.actual?.labor ?? [])]) {
    const { employeeId: id, name, rate } = entry;
    people.set(id, { id, name, rate, flat: !!entry.flat, role: people.get(id)?.role ?? "" });
  }
  return people;
}

function readEstimate(
  revenue: string,
  shifts: Shift[],
  people: Map<string, Person>,
  costs: Cost[],
): Estimate | string {
  const value = parseNumber(revenue);
  if (value === null || value < 0 || value > 100_000_000)
    return "Bitte geben Sie den Nettoumsatz zwischen 0 und 100.000.000 € ein.";
  const labor: Estimate["labor"] = [];
  for (const shift of shifts) {
    const person = people.get(shift.employeeId);
    if (!person) return "Bitte wählen Sie für jede Zeile eine Person aus.";
    if (!person.rate)
      return "Bitte hinterlegen Sie für " + person.name + " die persönlichen Kosten.";
    if (labor.some((row) => row.employeeId === person.id))
      return "Bitte fassen Sie die Stunden je Person in einer Zeile zusammen.";
    const hours = parseNumber(shift.hours);
    if (hours === null || hours <= 0 || hours > 24)
      return "Bitte geben Sie für " + person.name + " zwischen 0,01 und 24 Stunden ein.";
    labor.push({
      employeeId: person.id,
      name: person.name,
      hours,
      rate: person.rate,
      ...(person.flat && { flat: true }),
    });
  }
  const expenses: Expense[] = [];
  for (const [index, item] of costs.entries()) {
    const name = item.name.trim();
    const quantity = parseNumber(item.quantity);
    const price = parseNumber(item.price);
    if (!name || name.length > 120)
      return "Bitte geben Sie die Bezeichnung für Kostenposition " + (index + 1) + " ein.";
    if (quantity === null || quantity <= 0 || quantity > 100_000)
      return "Bitte geben Sie für „" + name + "“ eine Menge zwischen 0,01 und 100.000 ein.";
    if (price === null || price < 0 || price > 1_000_000)
      return "Bitte geben Sie für „" + name + "“ einen Einzelpreis zwischen 0 und 1.000.000 € ein.";
    if (lineCost(quantity, price) > 100_000_000)
      return "Die Kosten für „" + name + "“ dürfen 100.000.000 € nicht übersteigen.";
    expenses.push({ kind: item.kind, name, quantity, price });
  }
  return { revenue: value, labor, expenses };
}

function Calculation({
  children,
  visits = 1,
  covered = false,
  estimate,
  plan,
}: {
  children?: ReactNode;
  visits?: number;
  covered?: boolean;
  estimate: Estimate | null;
  plan?: Estimate | undefined;
}) {
  const total = estimate && summarize(estimate, visits);
  const target = plan && summarize(plan);
  const values = [
    ["Stunden", target && amount(target.hours), total && amount(total.hours)],
    ["Umsatz netto", plan && money(plan.revenue), estimate && money(estimate.revenue)],
    ["Personal", target && money(target.personnel), total && money(total.personnel)],
    [
      "Weitere Kosten",
      target && money(target.cost - target.personnel),
      total && money(total.cost - total.personnel),
    ],
    ["Einsatzkosten", target && money(target.cost), total && money(total.cost)],
  ];
  return (
    <aside className="je-summary" aria-live="polite">
      <h3>
        <Calculator />
        {plan ? "Plan-Ist-Vergleich" : children ? "Monatskalkulation" : "Kalkulation"}
      </h3>
      {children}
      <dl className={plan ? "je-comparison" : undefined}>
        {plan && (
          <div>
            <dt></dt>
            <dd>Plan</dd>
            <dd>Ist</dd>
          </div>
        )}
        {values.map(([label, planned, current]) => (
          <div key={label}>
            <dt>{label}</dt>
            {plan && <dd>{planned}</dd>}
            <dd>{current ?? "–"}</dd>
          </div>
        ))}
      </dl>
      <div className="je-total">
        <span>Deckungsbeitrag</span>
        <strong className={!covered && total && total.contribution < 0 ? "je-red" : undefined}>
          {total ? money(total.contribution) : "–"}
        </strong>
        {target && <span>Geplant {money(target.contribution)}</span>}
        {target && total && (
          <b>
            Abweichung {total.contribution > target.contribution ? "+" : ""}
            {money(total.contribution - target.contribution)}
          </b>
        )}
      </div>
      {covered && (
        <p className="je-note">Die Einnahmen für diesen Termin sind im Serienumsatz enthalten.</p>
      )}
      {!covered && total && total.contribution < 0 && (
        <p className="je-warning">
          <TriangleAlert />
          {money(-total.contribution)} fehlen zur Kostendeckung.
        </p>
      )}
      <p className="je-note">
        {total
          ? total.hours
            ? money(total.perHour) + " je Personalstunde vor Gemeinkosten."
            : "Keine Einsatzstunden in diesem Monat."
          : "Die Berechnung erscheint, sobald alle Beträge und Stunden vorliegen."}
      </p>
    </aside>
  );
}

function LineTotal({ qty, price }: { qty: string; price: number | null }) {
  const count = parseNumber(qty);
  return (
    <strong className="je-line-total">
      {count && count > 0 && price !== null && price >= 0 ? money(lineCost(count, price)) : "–"}
    </strong>
  );
}

export function JobEditor(props: Props) {
  return (
    <Entry
      key={props.data.companyId + ":" + (props.order?.id ?? props.job?.id) + ":" + props.mode}
      {...props}
    />
  );
}

function useYearCalendar(data: JobData, year: number | null) {
  const other = year !== null && year !== data.calendar?.year;
  const query = useQuery({
    queryKey: ["tnc-job-calendar", data.companyId, year],
    enabled: other,
    queryFn: async () => (await fetchJobs(data.companyId, year + "-01", null)).calendar ?? null,
    gcTime: 0,
    retry: false,
  });
  return {
    calendar: other ? (query.data ?? undefined) : data.calendar,
    failed: other && query.isError,
  };
}

function SeriesCalculation({
  data,
  rule,
  firstDay,
  estimate,
  unavailable,
}: {
  data: JobData;
  rule: SeriesRule;
  firstDay: string | null;
  estimate: Estimate | null;
  unavailable: string;
}) {
  const firstMonth = firstDay?.slice(0, 7) ?? "";
  const lastMonth = rule.end?.slice(0, 7) ?? "9999-12";
  const [selected, setSelected] = useState("");
  const month =
    firstMonth && selected >= firstMonth && selected <= lastMonth ? selected : firstMonth;
  const year = month && rule.skipHolidays ? Number(month.slice(0, 4)) : null;
  const calendar = useYearCalendar(data, year);
  const excluded = rule.skipHolidays ? calendar.calendar?.holidays?.[rule.region ?? ""] : [];
  const visits =
    month && !unavailable && excluded ? seriesMonthVisits(rule, month, excluded) : null;
  const billMonth = rule.revenueMode === "monthly" || month === firstMonth;
  const periodEstimate =
    estimate && visits !== null
      ? { ...estimate, revenue: visits > 0 && billMonth ? estimate.revenue : 0 }
      : null;
  const singleHours = estimate && summarize(estimate).hours;
  const regularDays = weekdays.filter((_, i) => rule.weekMask & (1 << i)).length;
  return (
    <Calculation estimate={periodEstimate} visits={visits ?? 0}>
      {month && (
        <div className="je-preview-month">
          <button
            type="button"
            aria-label="Vorheriger Kalkulationsmonat"
            disabled={month <= firstMonth}
            onClick={() => setSelected(monthDay(month, -1, 1).slice(0, 7))}
          >
            <ChevronLeft size={17} />
          </button>
          <strong>{monthName(month)}</strong>
          <button
            type="button"
            aria-label="Nächster Kalkulationsmonat"
            disabled={month >= lastMonth}
            onClick={() => setSelected(monthDay(month, 1, 1).slice(0, 7))}
          >
            <ChevronRight size={17} />
          </button>
        </div>
      )}
      <p className="je-note">
        {visits === null ? (
          unavailable ||
          (calendar.failed
            ? "Der Feiertagskalender konnte nicht geladen werden."
            : "Die Termine werden ermittelt …")
        ) : (
          <>
            {visits} {visits === 1 ? "Einsatz" : "Einsätze"}
            {singleHours !== null && (
              <>
                {" "}
                × {hoursLabel(singleHours)}
                {!selectedMonthDays(rule) && (
                  <> · regulär {hoursLabel(singleHours * regularDays)} pro Woche</>
                )}
              </>
            )}
          </>
        )}
      </p>
    </Calculation>
  );
}

function Entry({
  data,
  job: incoming,
  order: incomingOrder,
  mode,
  date,
  today,
  save,
  onClose,
}: Props) {
  const id = useId();
  // Keep the version that the user started editing, even if a background refetch completes.
  const [job] = useState(incoming);
  const [order] = useState(incomingOrder);
  const actual = mode === "actual";
  const initial = (actual && job?.actual) || order?.plan || job?.plan;
  const [jobId] = useState(() => job?.id ?? crypto.randomUUID());
  const [day, setDay] = useState(job?.date ?? (date < today ? today : date));
  const savedDays = selectedMonthDays(order ?? undefined);
  const [repeat, setRepeat] = useState<"once" | "week" | "month">(
    savedDays ? "month" : order ? "week" : "once",
  );
  const [dayFields, setDayFields] = useState(() =>
    (savedDays ?? [1]).map((day) => ({ key: crypto.randomUUID(), value: String(day || 1) })),
  );
  const focusNewDay = useRef<string | null>(null);
  const [lastDay, setLastDay] = useState(savedDays?.[0] === 0);
  const monthDays = lastDay
    ? [0]
    : dayFields
        .map(({ value }) => {
          const n = Number(value);
          return /^\d{1,2}$/.test(value) && n >= 1 && n <= 31 ? n : NaN;
        })
        .sort((a, b) => a - b);
  const duplicateDays = new Set(monthDays).size !== monthDays.length;
  const [weekMask, setWeekMask] = useState(order?.weekMask ?? 0);
  const [limited, setLimited] = useState(!!order?.end);
  const [end, setEnd] = useState(order?.end ?? "");
  const recurring = !job && !actual && repeat !== "once";
  const [site, setSite] = useState(order?.site ?? job?.site ?? "");
  const [skipHolidays, setSkipHolidays] = useState(order ? !!order.skipHolidays : true);
  const [manualRegion, setManualRegion] = useState({
    site: order?.site ?? "",
    code: order?.region ?? "",
  });
  const [revenueMode, setRevenueMode] = useState<"once" | "monthly" | "visit">(
    order?.revenueMode ?? "monthly",
  );
  const matches =
    data.calendar?.sites.filter((s) =>
      [s.name, s.name + " · " + s.city].some(
        (n) => n.trim().toLowerCase() === site.trim().toLowerCase(),
      ),
    ) ?? [];
  const matched = matches.length === 1 ? matches[0]?.region : null;
  const knownRegion = matched && stateNames[matched] ? matched : null;
  const region = knownRegion ?? (manualRegion.site === site ? manualRegion.code : "");
  const needsHolidays = recurring && skipHolidays;
  const startYear = /^\d{4}-\d{2}-\d{2}$/.test(day) ? Number(day.slice(0, 4)) : null;
  const holidayCalendar = useYearCalendar(data, needsHolidays && region ? startYear : null);
  const excluded = needsHolidays ? holidayCalendar.calendar?.holidays?.[region] : [];
  const rule = {
    start: day,
    end: limited ? end : null,
    weekMask: repeat === "month" ? 127 : weekMask,
    ...(repeat === "month" && { monthDays }),
    region: skipHolidays ? region || null : null,
    skipHolidays,
    revenueMode,
  };
  const firstDay = recurring ? (excluded ? firstSeriesDay(rule, excluded) : null) : day;
  const planningDay = firstDay ?? day;
  const [customSite, setCustomSite] = useState(Boolean(order?.site || job?.site));
  const [task, setTask] = useState(order?.task ?? job?.task ?? "");
  const [revenue, setRevenue] = useState(initial ? amount(initial.revenue) : "");
  const [shifts, setShifts] = useState<Shift[]>(
    () =>
      initial?.labor.map((row) => ({
        key: row.employeeId,
        employeeId: row.employeeId,
        hours: amount(row.hours),
      })) ?? [emptyShift()],
  );
  const [costs, setCosts] = useState<Cost[]>(
    () =>
      initial?.expenses.map((row) => ({
        ...row,
        key: crypto.randomUUID(),
        quantity: amount(row.quantity),
        price: amount(row.price),
      })) ?? [],
  );
  const [reviewedData, setReviewedData] = useState(data);
  const targetYear = /^\d{4}-\d{2}-\d{2}$/.test(planningDay)
    ? Number(planningDay.slice(0, 4))
    : null;
  const hasGross = data.employees.some(
    (person) => !person.archived && person.pay?.mode === "gross",
  );
  const rateCalendar = useYearCalendar(data, hasGross ? targetYear : null);
  const calendar = rateCalendar.calendar;
  const needsCalendar = hasGross && targetYear !== null && targetYear !== data.calendar?.year;
  const people = team(reviewedData, job, calendar, site);
  const [busy, setBusy] = useState(false);
  const saving = useRef(false);
  const [attempted, setAttempted] = useState(false);
  const [error, setError] = useState("");

  const monthStart = today.slice(0, 7) + "-01";
  const lockReason =
    job && job.date < monthStart
      ? "Der Monat ist abgeschlossen. Der Einsatz ist schreibgeschützt."
      : job && !actual && job.date < today
        ? "Der Einsatztag ist vorbei. Der Plan ist schreibgeschützt."
        : actual && day > today
          ? "Ist-Werte sind erst ab dem Einsatztag möglich."
          : !actual && job?.actual
            ? "Nach der Ist-Erfassung bleibt der Plan unverändert."
            : "";
  const disabled = busy || !!lockReason;

  const materials = useQuery({
    queryKey: ["job-materials", data.companyId],
    enabled: !lockReason,
    queryFn: async () => {
      const company = await loadCompanySetup(data.companyId, "");
      if (company.companyId !== data.companyId) throw new Error("Unbekanntes Unternehmen.");
      return (
        company.metrics?.items.filter(
          (item) =>
            item.active &&
            item.group === "betriebsmittel" &&
            company.metrics?.groups.betriebsmittel,
        ) ?? []
      );
    },
    retry: false,
    gcTime: 0,
  });

  const live = team(data, job, calendar, site);
  const teamChanged = shifts.some(
    ({ employeeId }) =>
      employeeId &&
      (people.get(employeeId)?.flat !== live.get(employeeId)?.flat ||
        people.get(employeeId)?.rate !== live.get(employeeId)?.rate ||
        people.get(employeeId)?.name !== live.get(employeeId)?.name),
  );
  const missingRate = shifts.some(({ employeeId }) => employeeId && !people.get(employeeId)?.rate);
  const invalidDay =
    !/^\d{4}-\d{2}-\d{2}$/.test(day) || day < (actual ? monthStart : today) || day > "9999-12-31";
  const estimate = readEstimate(revenue, shifts, people, costs);
  const seriesWarning = !recurring
    ? ""
    : repeat === "month" && monthDays.some((d) => !Number.isInteger(d))
      ? "Bitte einen Monatstag von 1 bis 31 eingeben."
      : repeat === "month" && duplicateDays
        ? "Bitte jeden Monatstag nur einmal eingeben."
        : !rule.weekMask
          ? "Bitte wählen Sie mindestens einen Wochentag."
          : limited && (!end || end < day || end > "9999-12-31")
            ? "Bitte geben Sie ein Enddatum ab dem Startdatum ein."
            : needsHolidays && !region
              ? "Bitte wählen Sie das Bundesland des Einsatzorts."
              : needsHolidays && !excluded
                ? holidayCalendar.failed
                  ? "Der Feiertagskalender konnte nicht geladen werden. Bitte erneut laden."
                  : "Der Feiertagskalender wird geladen."
                : !firstDay
                  ? "Im gewählten Zeitraum liegt kein Einsatz an den ausgewählten Tagen."
                  : "";
  const warning =
    !site.trim() || !task.trim()
      ? "Bitte geben Sie Einsatzort und Tätigkeit ein."
      : !day
        ? "Bitte geben Sie das Einsatzdatum ein."
        : invalidDay
          ? "Das Datum liegt außerhalb des offenen Zeitraums."
          : seriesWarning || (typeof estimate === "string" ? estimate : "");

  const labor = shifts.flatMap(({ employeeId, hours }) => {
    const value = parseNumber(hours);
    const person = people.get(employeeId);
    return person && value !== null && value > 0 && value <= 24
      ? [{ employeeId, hours: value, name: person.name }]
      : [];
  });
  const draft: WorkHoursDraft = {
    start: planningDay,
    end: recurring ? rule.end : day,
    weekMask: recurring ? rule.weekMask : 127,
    ...(repeat === "month" && { monthDays }),
    region: recurring ? rule.region : null,
    ...(job && { excludeJob: job.id }),
    ...(order && { excludeSeries: order.id }),
    labor: labor.map(({ employeeId, hours }) => ({ employeeId, hours })),
  };
  const checkHours = !lockReason && !invalidDay && !seriesWarning && labor.length > 0;
  const workload = useQuery({
    queryKey: ["job-work-hours", data.companyId, draft],
    enabled: checkHours,
    queryFn: ({ signal }) => fetchWorkHourWarnings(data.companyId, draft, signal),
    retry: false,
    gcTime: 0,
    refetchInterval: 30000,
  });
  const hoursWarnings = checkHours
    ? (workload.data ??
      knownDayWarnings(
        planningDay,
        labor,
        order ? data.jobs.filter((j) => j.series?.id !== order.id) : data.jobs,
        job?.id,
      ))
    : [];

  function updateShift(key: string, patch: Partial<Shift>) {
    setShifts((rows) => rows.map((row) => (row.key === key ? { ...row, ...patch } : row)));
  }
  function updateCost(key: string, patch: Partial<Cost>) {
    setCosts((rows) => rows.map((row) => (row.key === key ? { ...row, ...patch } : row)));
  }
  function addCost(materialId?: string) {
    const item = materialId ? materials.data?.find((row) => row.id === materialId) : undefined;
    if (materialId && !item) return;
    const name = item ? item.name + " (" + item.unit + ")" : "";
    const price = parseNumber(item?.tariff?.standard ?? "");
    setCosts((rows) => [
      ...rows,
      {
        key: crypto.randomUUID(),
        kind: "material",
        name: name.length > 120 ? (item?.name ?? "").slice(0, 120) : name,
        price: price === null ? "" : amount(price),
        priceHint:
          item && price === null
            ? item.tariff?.standard
              ? "Der Standardpreis für „" +
                item.name +
                "“ hat mehr als zwei Nachkommastellen. Bitte geben Sie einen Preis in Centgenauigkeit ein."
              : "Bitte ergänzen Sie den Einzelpreis für „" + item.name + "“."
            : "",
        quantity: "1",
      },
    ]);
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving.current || lockReason) return;
    setAttempted(true);
    setError("");
    if (warning || teamChanged || typeof estimate === "string") return;
    if ((actual && !job) || (!actual && job?.actual)) return;
    const updated: Job =
      actual && job
        ? { ...job, actual: estimate }
        : {
            id: jobId,
            date: planningDay,
            ...(job?.series && { series: job.series }),
            task: task.trim(),
            site: site.trim(),
            version: job?.version ?? 0,
            plan: estimate,
            actual: null,
          };
    saving.current = true;
    setBusy(true);
    try {
      const result = await save(
        order
          ? {
              kind: "reviseOrder",
              id: order.id,
              version: order.version,
              from: day,
              job: updated,
              rule,
            }
          : recurring
            ? { kind: "series", job: updated, rule }
            : { kind: mode, job: updated },
      );
      if (order) {
        if (result.companyId !== data.companyId || result.changedOrderId !== order.orderId)
          throw new Error("Auftragsänderung wurde nicht bestätigt.");
        onClose(undefined, result.workHourWarnings, order.orderId);
        return;
      }
      const saved = result.jobs.find((row) =>
        recurring ? row.series?.id === jobId && row.date === firstDay : row.id === jobId,
      );
      if (!saved || result.companyId !== data.companyId)
        throw new Error("Speicherung nicht bestätigt. Bitte prüfen Sie die Übersicht.");
      if (result.workHourWarnings?.length) onClose(saved, result.workHourWarnings);
      else onClose(saved);
    } catch (reason) {
      setError(
        reason instanceof Error ? reason.message : "Einsatz konnte nicht gespeichert werden.",
      );
    } finally {
      saving.current = false;
      setBusy(false);
    }
  }

  const knownSites = data.calendar?.sites ?? calendar?.sites ?? [];
  const cleaning = knownSites.some((s) => s.cleaningSite);
  const customerSites = knownSites.filter((s) => s.cleaningSite?.kind === "customer");
  const siteLabel = (s: { name: string; city: string }) => s.name + (s.city ? " · " + s.city : "");
  const chosen = customerSites.find((s) => siteLabel(s) === site);
  const title = order
    ? "Auftrag bearbeiten"
    : actual
      ? job?.actual
        ? "Ist-Werte bearbeiten"
        : "Ist-Werte erfassen"
      : job
        ? "Plan bearbeiten"
        : "Einsatz planen";
  const revenueField = (
    <label className="je-revenue-field">
      {recurring
        ? revenueMode === "monthly"
          ? "Monatlicher Umsatz netto (€)"
          : revenueMode === "visit"
            ? "Umsatz netto je Einsatz (€)"
            : "Einmaliger Umsatz netto (€)"
        : "Umsatz netto (€)"}
      <input
        required
        inputMode="decimal"
        readOnly={
          !!job?.series?.revenueMode &&
          job.series.revenueMode !== "visit" &&
          (!actual || job.plan.revenue === 0)
        }
        value={revenue}
        placeholder="0,00"
        onChange={(event) => setRevenue(event.target.value)}
      />
    </label>
  );
  return (
    <form className="job-editor" onSubmit={submit} noValidate aria-label={title}>
      <div className="je-title">
        <h2>
          <House />
          {title}
        </h2>
        <Button type="button" variant="ghost" disabled={busy} onClick={() => onClose()}>
          Abbrechen
        </Button>
      </div>
      {lockReason && (
        <p className="je-warning" role="status">
          {lockReason}
        </p>
      )}
      <fieldset disabled={disabled} className="je-content">
        <div className="je-fields">
          <div className="je-basics">
            {cleaning && !actual && (
              <div>
                <label htmlFor={id + "customer"}>Einsatzort</label>
                <BranchSelect
                  id={id + "customer"}
                  disabled={disabled}
                  branches={[...customerSites, { id: "custom", name: "Anderer Einsatzort" }]}
                  value={chosen?.id ?? (customSite ? "custom" : "")}
                  placeholder="Einsatzort auswählen"
                  onValueChange={(key) => {
                    setCustomSite(key === "custom");
                    const customer = customerSites.find((s) => s.id === key);
                    setSite(customer ? siteLabel(customer) : "");
                  }}
                />
              </div>
            )}
            {(!cleaning || actual || (!chosen && (customSite || !customerSites.length))) && (
              <label>
                {cleaning && !actual ? "Name des Einsatzorts" : "Einsatzort"}
                <input
                  required
                  maxLength={160}
                  value={site}
                  readOnly={actual}
                  list={id + "sites"}
                  placeholder="z. B. Hotel Harzblick"
                  onChange={(event) => setSite(event.target.value)}
                />
              </label>
            )}
            <label>
              Tätigkeit
              <input
                required
                maxLength={160}
                value={task}
                readOnly={actual}
                list={id + "tasks"}
                placeholder="z. B. Grundreinigung"
                onChange={(event) => setTask(event.target.value)}
              />
            </label>
            <label>
              {order ? "Änderung gültig ab" : recurring ? "Startdatum" : "Datum"}
              <input
                required
                type="date"
                min={actual ? monthStart : today}
                max={actual ? today : "9999-12-31"}
                value={day}
                readOnly={!!order || actual || !!job?.series}
                onChange={(event) => setDay(event.target.value)}
              />
            </label>

            <datalist id={id + "sites"}>
              {[
                ...new Set([
                  ...(cleaning ? customerSites : knownSites).map(siteLabel),
                  ...data.jobs.map((row) => row.site),
                ]),
              ].map((name) => (
                <option key={name} value={name} />
              ))}
            </datalist>
            <datalist id={id + "tasks"}>
              {[...new Set(data.jobs.map((row) => row.task))].map((name) => (
                <option key={name} value={name} />
              ))}
            </datalist>
          </div>
          {(job || actual) && revenueField}
          {!job && !actual && (
            <div className="je-recurrence">
              <div className="je-repeat-options" role="group" aria-label="Wiederholung">
                <strong>Wiederholung</strong>
                {(
                  [
                    ["once", "Einmalig"],
                    ["week", "Wöchentlich"],
                    ["month", "Monatlich"],
                  ] as const
                )
                  .filter(([key]) => !order || key !== "once")
                  .map(([key, label]) => (
                    <button
                      type="button"
                      key={key}
                      aria-pressed={repeat === key}
                      onClick={() => setRepeat(key)}
                    >
                      {label}
                    </button>
                  ))}
              </div>
              {!recurring && revenueField}
              {recurring && (
                <>
                  {repeat === "month" ? (
                    <div className="je-month-day">
                      <div className="je-repeat-options" role="group" aria-label="Termin im Monat">
                        <strong>Termin im Monat</strong>
                        <button
                          type="button"
                          aria-pressed={!lastDay}
                          onClick={() => setLastDay(false)}
                        >
                          Feste Monatstage
                        </button>
                        <button
                          type="button"
                          aria-pressed={lastDay}
                          onClick={() => setLastDay(true)}
                        >
                          Letzter Kalendertag
                        </button>
                      </div>
                      {!lastDay && (
                        <fieldset className="je-month-days">
                          <legend>Tage im Monat (1–31)</legend>
                          <div className="je-month-inputs">
                            {dayFields.map(({ key, value }, index) => (
                              <div className="je-month-input" key={key}>
                                <input
                                  type="number"
                                  min={1}
                                  max={31}
                                  step={1}
                                  inputMode="numeric"
                                  aria-label={
                                    index === 0
                                      ? "Tag im Monat (1–31)"
                                      : index + 1 + ". Tag im Monat (1–31)"
                                  }
                                  ref={(node) => {
                                    if (node && focusNewDay.current === key) {
                                      node.focus();
                                      focusNewDay.current = null;
                                    }
                                  }}
                                  value={value}
                                  onChange={(event) => {
                                    const value = event.target.value;
                                    setDayFields((rows) =>
                                      rows.map((row) => (row.key === key ? { key, value } : row)),
                                    );
                                  }}
                                />
                                {dayFields.length > 1 && (
                                  <Button
                                    variant="ghost"
                                    size="icon"
                                    type="button"
                                    aria-label={index + 1 + ". Monatstag entfernen"}
                                    onClick={() =>
                                      setDayFields((rows) => rows.filter((row) => row.key !== key))
                                    }
                                  >
                                    <Trash2 />
                                  </Button>
                                )}
                              </div>
                            ))}
                            {dayFields.length < 31 && (
                              <Button
                                variant="gold"
                                type="button"
                                onClick={() => {
                                  const key = crypto.randomUUID();
                                  focusNewDay.current = key;
                                  setDayFields((rows) => [...rows, { key, value: "" }]);
                                }}
                              >
                                <Plus />
                                Tag hinzufügen
                              </Button>
                            )}
                          </div>
                          {monthDays.some((d) => d > 28) && (
                            <p className="je-note">
                              Fehlt ein gewählter Tag in einem Monat, entfällt dieser Termin.
                            </p>
                          )}
                        </fieldset>
                      )}
                    </div>
                  ) : (
                    <div className="je-repeat-options" role="group" aria-label="Wochentage">
                      <strong>Wochentage</strong>
                      {weekdays.map((label, i) => (
                        <button
                          key={label}
                          type="button"
                          aria-label={label}
                          aria-pressed={!!(weekMask & (1 << i))}
                          onClick={() => setWeekMask((mask) => mask ^ (1 << i))}
                        >
                          {label.slice(0, 2)}
                        </button>
                      ))}
                    </div>
                  )}
                  <div className="je-repeat-options" role="group" aria-label="Laufzeit">
                    <strong>Laufzeit</strong>
                    <button type="button" aria-pressed={!limited} onClick={() => setLimited(false)}>
                      Unbefristet
                    </button>
                    <button type="button" aria-pressed={limited} onClick={() => setLimited(true)}>
                      Bis Datum
                    </button>
                    {limited && (
                      <input
                        type="date"
                        aria-label="Enddatum (einschließlich)"
                        min={day}
                        max="9999-12-31"
                        value={end}
                        onChange={(e) => setEnd(e.target.value)}
                      />
                    )}
                  </div>
                  <div className="je-repeat-options">
                    <label className="je-holiday-choice">
                      <input
                        type="checkbox"
                        checked={skipHolidays}
                        onChange={(e) => setSkipHolidays(e.target.checked)}
                      />
                      Feiertage auslassen
                    </label>
                    {skipHolidays &&
                      (knownRegion ? (
                        <span>{stateNames[knownRegion]}</span>
                      ) : (
                        <BranchSelect
                          ariaLabel="Bundesland des Einsatzorts"
                          branches={Object.entries(stateNames).map(([id, name]) => ({ id, name }))}
                          value={region}
                          onValueChange={(code) => setManualRegion({ site, code })}
                          placeholder="Bundesland auswählen"
                        />
                      ))}
                  </div>
                  <div className="je-repeat-options" role="group" aria-label="Einnahmen">
                    <strong>Einnahmen</strong>
                    {order?.revenueMode === "visit" && (
                      <button
                        type="button"
                        aria-pressed={revenueMode === "visit"}
                        onClick={() => setRevenueMode("visit")}
                      >
                        Je Einsatz
                      </button>
                    )}
                    <button
                      type="button"
                      aria-pressed={revenueMode === "once"}
                      onClick={() => setRevenueMode("once")}
                    >
                      Einmalig für den Auftrag
                    </button>
                    <button
                      type="button"
                      aria-pressed={revenueMode === "monthly"}
                      onClick={() => setRevenueMode("monthly")}
                    >
                      Monatlich
                    </button>
                  </div>
                  {revenueField}
                  <p className="je-note" aria-live="polite">
                    {!seriesWarning &&
                      firstDay &&
                      "Erster Einsatz am " + displayDay(firstDay) + ". "}
                    {revenueMode === "monthly"
                      ? "Der Monatsbetrag zählt beim ersten Einsatz jedes Monats."
                      : revenueMode === "visit"
                        ? "Der Betrag gilt je Einsatz."
                        : "Der Auftragsbetrag zählt einmal beim ersten Einsatz."}{" "}
                    Stunden und Kosten gelten je Termin.
                  </p>
                </>
              )}
            </div>
          )}
          {hasGross && (
            <p className="je-note">
              {needsCalendar && !calendar
                ? rateCalendar.failed
                  ? "Der Standortkalender konnte nicht geladen werden."
                  : "Standortkalender wird geladen …"
                : calendar &&
                  (calendar.sites.length === 1
                    ? "Stundensatz nach Standortkalender · " + calendar.sites[0]!.name
                    : selectedCalendarSites(calendar, site).length === 1
                      ? "Stundensatz nach Standortkalender · " +
                        selectedCalendarSites(calendar, site)[0]!.name
                      : calendar.sites.length
                        ? "Stundensatz nach dem Durchschnitt Ihrer Standorte."
                        : "Stundensatz nach bundesweitem Kalender.")}
            </p>
          )}
          {actual && !job?.actual && (
            <p className="je-note">
              Die Planwerte sind vorausgefüllt. Bitte prüfen Sie die tatsächlich angefallenen
              Stunden, Kosten und Erlöse.
            </p>
          )}
          <section>
            <h3>
              <UsersRound />
              Team und Arbeitszeit
            </h3>
            {!people.size ? (
              <p>
                Bitte legen Sie zuerst unter{" "}
                <Link to="/team" target="_blank" rel="noopener noreferrer">
                  Team
                </Link>{" "}
                Mitarbeitende an. Ein eigener Login ist dafür nicht nötig.
              </p>
            ) : (
              shifts.map(({ key, employeeId, hours }, index) => {
                const person = people.get(employeeId);
                return (
                  <div key={key} className="je-person">
                    <div className="je-choice">
                      <label htmlFor={key}>Person {index + 1}</label>
                      <Select
                        value={employeeId}
                        onValueChange={(value) => updateShift(key, { employeeId: value })}
                        disabled={disabled}
                      >
                        <SelectTrigger id={key} className="branch-select-trigger">
                          <SelectValue placeholder="Person auswählen" />
                        </SelectTrigger>
                        <SelectContent className="branch-select-menu je-menu">
                          {[...people.values()].map((item) => (
                            <SelectItem
                              key={item.id}
                              value={item.id}
                              disabled={shifts.some(
                                (row) => row.key !== key && row.employeeId === item.id,
                              )}
                            >
                              {item.name}
                              {item.role ? " · " + item.role : ""}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </div>
                    <label>
                      Stunden pro Tag
                      <input
                        required
                        aria-label={"Stunden pro Tag · Person " + (index + 1)}
                        inputMode="decimal"
                        value={hours}
                        placeholder="0,00"
                        onChange={(event) => updateShift(key, { hours: event.target.value })}
                      />
                    </label>
                    <span className="je-rate">
                      {person
                        ? person.rate
                          ? money(person.rate) + (person.flat ? " je Einsatz" : "/h")
                          : "Satz fehlt"
                        : "–"}
                    </span>
                    {person?.flat && person.rate ? (
                      <strong className="je-line-total">{money(person.rate)}</strong>
                    ) : (
                      <LineTotal qty={hours} price={person?.rate ?? null} />
                    )}
                    <Button
                      variant="ghost"
                      type="button"
                      size="icon"
                      aria-label={"Person " + (index + 1) + " entfernen"}
                      disabled={shifts.length === 1}
                      onClick={() => setShifts((rows) => rows.filter((row) => row.key !== key))}
                    >
                      <Trash2 />
                    </Button>
                  </div>
                );
              })
            )}
            <WorkHoursNotice warnings={hoursWarnings} editing />
            {checkHours && workload.isError && (
              <p className="je-note" role="status">
                Die standortübergreifende Stundenprüfung ist gerade nicht verfügbar.
              </p>
            )}
            {missingRate && (
              <p className="je-warning">
                Persönliche Kosten fehlen. Bitte unter{" "}
                <Link to="/kennzahlen" target="_blank" rel="noopener noreferrer">
                  Kennzahlen
                </Link>{" "}
                oder im{" "}
                <Link to="/team" target="_blank" rel="noopener noreferrer">
                  Team
                </Link>{" "}
                ergänzen.
              </p>
            )}
            {teamChanged && (
              <p className="je-warning">
                Teamdaten haben sich geändert. Bitte übernehmen Sie die aktuellen Werte.
              </p>
            )}
            <div className="je-actions">
              {shifts.length < Math.min(people.size, 100) && (
                <Button
                  variant="branch"
                  type="button"
                  onClick={() => setShifts((rows) => [...rows, emptyShift()])}
                >
                  <Plus />
                  Mitarbeitende hinzufügen
                </Button>
              )}
              {(teamChanged || live.size !== people.size) && (
                <Button
                  variant="branch"
                  type="button"
                  onClick={() => {
                    setReviewedData(data);
                    setShifts((rows) =>
                      rows.map((row) =>
                        live.has(row.employeeId) ? row : { ...row, employeeId: "" },
                      ),
                    );
                  }}
                >
                  Team aktualisieren
                </Button>
              )}
            </div>
          </section>
          <section>
            <h3>
              <Package />
              Material und weitere Kosten
            </h3>
            {costs.map((row, index) => (
              <div key={row.key} className="je-cost">
                <div className="je-choice">
                  <label htmlFor={row.key}>Kostenart</label>
                  <Select
                    value={row.kind}
                    onValueChange={(value) =>
                      updateCost(row.key, { kind: value as Expense["kind"] })
                    }
                    disabled={disabled}
                  >
                    <SelectTrigger id={row.key} className="branch-select-trigger">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent className="branch-select-menu je-menu">
                      {Object.entries(expenseLabels).map(([key, label]) => (
                        <SelectItem key={key} value={key}>
                          {label}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                <label>
                  Bezeichnung
                  <input
                    required
                    maxLength={120}
                    value={row.name}
                    onChange={(event) => updateCost(row.key, { name: event.target.value })}
                  />
                </label>
                <label>
                  Menge
                  <input
                    required
                    inputMode="decimal"
                    value={row.quantity}
                    onChange={(event) => updateCost(row.key, { quantity: event.target.value })}
                  />
                </label>
                <label>
                  Einzelpreis (€)
                  <input
                    required
                    inputMode="decimal"
                    value={row.price}
                    placeholder="0,00"
                    onChange={(event) => updateCost(row.key, { price: event.target.value })}
                  />
                </label>
                <LineTotal qty={row.quantity} price={parseNumber(row.price)} />
                <Button
                  variant="ghost"
                  type="button"
                  size="icon"
                  aria-label={"Position " + (index + 1) + " entfernen"}
                  onClick={() => setCosts((rows) => rows.filter((item) => item.key !== row.key))}
                >
                  <Trash2 />
                </Button>
              </div>
            ))}
            {costs.some((row) => row.priceHint && !row.price) && (
              <p className="je-note" role="status">
                {costs.find((row) => row.priceHint && !row.price)?.priceHint}
              </p>
            )}
            {costs.length < 200 && (
              <div className="je-actions">
                <Button variant="branch" type="button" onClick={() => addCost()}>
                  <Plus />
                  Position hinzufügen
                </Button>
                {!!materials.data?.length && (
                  <Select value="" onValueChange={addCost} disabled={disabled}>
                    <SelectTrigger
                      className="branch-select-trigger"
                      aria-label="Betriebsmittel übernehmen"
                    >
                      <SelectValue placeholder="Aus Betriebsmitteln wählen" />
                    </SelectTrigger>
                    <SelectContent className="branch-select-menu je-menu">
                      {materials.data.map((item) => (
                        <SelectItem key={item.id} value={item.id}>
                          {item.name} · {item.unit}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                )}
              </div>
            )}
            {!!materials.data?.length && (
              <p className="je-note">
                Betriebsmittel fließen zum angezeigten Preis in die Kalkulation ein. Sie können den
                Standardpreis anpassen. Der Lagerbestand bleibt unverändert.
              </p>
            )}
          </section>
        </div>
        <div className="je-side">
          {order ? (
            <aside className="je-summary" aria-live="polite">
              <h3>
                <Calculator />
                Auftragsänderung
              </h3>
              <p>
                Gültig ab {displayDay(day)} · {seriesDays(rule)}
              </p>
              {typeof estimate !== "string" && (
                <dl>
                  <div>
                    <dt>Personalstunden je Termin</dt>
                    <dd>{hoursLabel(summarize(estimate).hours)}</dd>
                  </div>
                  <div>
                    <dt>Kosten je Termin</dt>
                    <dd>{money(summarize(estimate).cost)}</dd>
                  </div>
                </dl>
              )}
              <p>
                Offene Termine werden ab diesem Datum neu geplant. Einzeln abgesagte Termine bleiben
                ausgenommen.
              </p>
            </aside>
          ) : recurring ? (
            <SeriesCalculation
              key={day}
              data={data}
              rule={rule}
              firstDay={firstDay}
              estimate={typeof estimate === "string" || teamChanged ? null : estimate}
              unavailable={invalidDay ? "Bitte ein gültiges Startdatum eingeben." : seriesWarning}
            />
          ) : (
            <Calculation
              covered={coveredBySeries(job)}
              estimate={typeof estimate === "string" || teamChanged ? null : estimate}
              plan={actual ? job?.plan : undefined}
            />
          )}
          {(error || (attempted && warning)) && (
            <p className="je-warning" role="alert">
              {error || warning}
            </p>
          )}
          <Button
            type="submit"
            variant="gold"
            disabled={disabled || !people.size || teamChanged || missingRate}
          >
            <Save />
            {busy
              ? "Wird gespeichert …"
              : order
                ? "Auftragsänderung speichern"
                : actual
                  ? "Ist-Werte speichern"
                  : recurring
                    ? "Serie speichern"
                    : "Plan speichern"}
          </Button>
        </div>
      </fieldset>
    </form>
  );
}
