import { createFileRoute, Link, redirect } from "@tanstack/react-router";
import { useState } from "react";
import {
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  ChartNoAxesColumnIncreasing,
  ChevronDown,
  ChevronUp,
  Coins,
  House,
  Info,
  Plus,
  TriangleAlert,
  Wallet,
} from "lucide-react";
import { useAdminCompanyView, type CompanyScope } from "@/components/admin-company-view";
import { AppShell } from "@/components/app-shell";
import { BranchSelect } from "@/components/branch-select";
import { SignOutButton } from "@/components/sign-out-button";
import { CompanySignature } from "@/components/company-signature";
import { Button } from "@/components/ui/button";
import { WorkHoursNotice } from "@/components/jobs/work-hours-notice";
import { knownDayWarnings } from "@/lib/job-work-hours";
import { JobEditor } from "@/components/jobs/job-editor";
import { JobActions, JobDetails } from "@/components/jobs/job-details";
import { checkAccountAccess } from "@/lib/account-auth";
import { useBerlinDay } from "@/hooks/use-history-month";
import { firstHistoryMonth } from "@/lib/history-window";
import { useJobs } from "@/hooks/use-jobs";
import {
  coveredBySeries,
  displayDay,
  hoursLabel,
  money,
  summarize,
  type Job,
  type WorkHourWarning,
} from "@/lib/jobs";
import { showSaved } from "@/lib/save-notice";
import "@/components/jobs/overview.css";

export const Route = createFileRoute("/einsaetze")({
  ssr: false,
  head: () => ({
    meta: [{ title: "Einsätze · TheNumbersCheck" }, { name: "robots", content: "noindex" }],
  }),
  beforeLoad: async () => {
    const access = await checkAccountAccess();
    if (access.kind === "admin") throw redirect({ to: "/administrator/unternehmen" });
    if (access.kind !== "company_member") throw redirect({ to: "/anmelden" });
    if (access.role !== "leitung") throw redirect({ to: "/ablesung" });
    return { access };
  },
  component: JobsPage,
});

function JobsPage() {
  const { access } = Route.useRouteContext();
  return <JobsView access={access} />;
}

export function JobsView({ access }: { access: CompanyScope }) {
  return (
    <AppShell>
      <header className="dashboard-header jobs-header">
        <div className="page-heading">
          <h1>Einsätze</h1>
          <CompanySignature name={access.companyName} />
        </div>
        <SignOutButton />
      </header>
      <JobsOverview key={access.userId + ":" + access.companyId} companyId={access.companyId} />
    </AppShell>
  );
}

const columns = [
  ["site", "Einsatzort"],
  ["hours", "Stunden"],
  ["revenue", "Umsatz"],
  ["cost", "Kosten"],
  ["contribution", "Deckungsbeitrag"],
  ["perHour", "Pro Stunde"],
] as const;
type Sort = (typeof columns)[number][0];
type Editing = { mode: "plan" | "actual"; job: Job | null };
const currency = new Intl.NumberFormat("de-DE", {
  style: "currency",
  currency: "EUR",
  minimumFractionDigits: 0,
  maximumFractionDigits: 2,
});

export function JobsOverview({ companyId }: { companyId: string }) {
  const readOnly = !!useAdminCompanyView();
  const today = useBerlinDay();
  const floor = firstHistoryMonth(today.slice(0, 7));
  const [date, setDate] = useState(today);
  const [daily, setDaily] = useState(false);
  const [site, setSite] = useState("");
  const [status, setStatus] = useState<"all" | "actual" | "open">("all");
  const [sort, setSort] = useState<Sort>("contribution");
  const [desc, setDesc] = useState(true);
  const [open, setOpen] = useState("");
  const [savedHours, setSavedHours] = useState<{ id: string; warnings: WorkHourWarning[] } | null>(
    null,
  );
  const [editor, setEditor] = useState<Editing | null>(null);
  const chosen = date.slice(0, 7) < floor ? today : date;
  const month = chosen.slice(0, 7);
  const { data, error, save, saving, reload } = useJobs(companyId, month);
  const jobs = data?.jobs ?? [];
  const byDate = jobs.filter((j) => !daily || j.date === chosen);
  const locations = Array.from(new Set(byDate.map((j) => j.site))).sort((a, b) =>
    a.localeCompare(b, "de"),
  );
  const filter = locations.includes(site) ? site : "";
  const atSite = byDate.filter((j) => !filter || j.site === filter);
  const completed = atSite.filter((j) => j.actual).length;
  const mixed = completed > 0 && completed < atSite.length;
  const activeStatus = mixed ? status : "all";
  const rows = atSite
    .filter((j) => activeStatus === "all" || (activeStatus === "actual") === !!j.actual)
    .map((job) => {
      const value = job.actual ?? job.plan;
      return { job, site: job.site, revenue: value.revenue, ...summarize(value) };
    });
  rows.sort(
    (a, b) =>
      (desc ? -1 : 1) *
        (sort === "site" ? a.site.localeCompare(b.site, "de") : a[sort] - b[sort]) ||
      b.job.date.localeCompare(a.job.date),
  );
  const total = (key: "revenue" | "cost" | "contribution") =>
    rows.reduce((n, r) => n + Math.round(r[key] * 100), 0) / 100;
  const summary = [
    { label: "Umsatz netto", value: total("revenue"), Icon: Coins },
    { label: "Einsatzkosten", value: total("cost"), Icon: Wallet },
    { label: "Deckungsbeitrag", value: total("contribution"), Icon: ChartNoAxesColumnIncreasing },
  ];
  const actualCount = rows.filter((r) => r.job.actual).length;
  const hasStaff = data?.employees.some((e) => !e.archived);
  const ready = data?.employees.some((e) => !e.archived && e.rate !== null);
  const locked = month < today.slice(0, 7);
  function changeDate(next: string) {
    if (next.length !== (daily ? 10 : 7) || next.slice(0, 7) < floor) return;
    setSavedHours(null);
    setDate(daily ? next : next === today.slice(0, 7) ? today : next + "-01");
    setSite("");
    setStatus("all");
    setOpen("");
  }
  function edit(job: Job | null, mode: Editing["mode"]) {
    setSavedHours(null);
    setEditor({ job, mode });
    window.scrollTo({ top: 0 });
  }
  if (error)
    return (
      <div role="alert" className="jobs-empty">
        {error}{" "}
        <Button variant="outline" onClick={reload}>
          Erneut versuchen
        </Button>
      </div>
    );
  if (!readOnly && editor && data)
    return (
      <JobEditor
        data={data}
        job={editor.job}
        mode={editor.mode}
        date={chosen}
        today={today}
        save={save}
        onClose={(saved, warnings) => {
          if (saved) {
            setSavedHours(warnings ? { id: saved.id, warnings } : null);
            setOpen(saved.id);
            setDate(saved.date);
            setSite("");
            setStatus("all");
            showSaved();
          }
          setEditor(null);
        }}
      />
    );
  return (
    <div className="jobs-page">
      <div className="jobs-toolbar">
        <div className="jobs-toggle">
          <button
            aria-pressed={!daily}
            onClick={() => {
              setDaily(false);
              setSite("");
              setStatus("all");
            }}
          >
            Monat
          </button>
          <button
            aria-pressed={daily}
            onClick={() => {
              setDaily(true);
              setSite("");
              setStatus("all");
            }}
          >
            Tag
          </button>
        </div>
        <input
          type={daily ? "date" : "month"}
          aria-label={daily ? "Einsatztag" : "Einsatzmonat"}
          max={daily ? "9999-12-31" : "9999-12"}
          min={daily ? floor + "-01" : floor}
          value={daily ? chosen : month}
          onChange={(e) => changeDate(e.target.value)}
        />
        <BranchSelect
          branches={locations.map((name) => ({ name, id: "site:" + name }))}
          value={filter ? "site:" + filter : ""}
          onValueChange={(id) => {
            setSite(id.slice(5));
            setStatus("all");
            setOpen("");
          }}
          emptyOption="Alle Einsatzorte"
          ariaLabel="Einsatzort filtern"
        />
        {!readOnly && (
          <Button
            variant="gold"
            disabled={!data || !ready || locked || saving}
            onClick={() => edit(null, "plan")}
          >
            <Plus />
            Einsatz planen
          </Button>
        )}
      </div>
      {!data ? (
        <p role="status">Einsätze werden geladen …</p>
      ) : (
        <>
          {!readOnly && (!hasStaff || !ready) && !locked && (
            <div className="jobs-onboarding">
              <House aria-hidden="true" size={28} />
              <div>
                <h2>
                  {hasStaff ? "Persönliche Kosten festlegen" : "Den ersten Einsatz vorbereiten"}
                </h2>
                <p>
                  Legen Sie für die eingeplanten Mitarbeitenden die persönlichen Kosten fest. Ein
                  Login ist dafür optional.
                </p>
              </div>
              <Button variant="gold" asChild>
                <Link to="/team">Zum Team</Link>
              </Button>
            </div>
          )}
          <div className="jobs-heading">
            <h2>{daily ? "Tagesübersicht" : "Monatsübersicht"}</h2>
            {mixed ? (
              <div className="jobs-toggle jobs-status" role="group" aria-label="Stand der Einsätze">
                {(
                  [
                    ["all", "Alle"],
                    ["actual", completed + " mit Ist-Werten"],
                    ["open", atSite.length - completed + " nur geplant"],
                  ] as const
                ).map(([key, title]) => (
                  <button
                    key={key}
                    aria-pressed={status === key}
                    onClick={() => {
                      setStatus(key);
                      setOpen("");
                    }}
                  >
                    {title}
                  </button>
                ))}
              </div>
            ) : (
              <span>
                {[
                  locked ? "Monat abgeschlossen" : "",
                  rows.length
                    ? actualCount
                      ? actualCount + " mit Ist-Werten"
                      : rows.length + " nur geplant"
                    : "",
                ]
                  .filter(Boolean)
                  .join(" · ")}
              </span>
            )}
          </div>
          <div className="jobs-summary">
            {summary.map(({ label, value, Icon }) => (
              <div key={label}>
                <Icon aria-hidden="true" />
                <div>
                  <h3>
                    {label}
                    {rows.length > actualCount && (
                      <small className="jobs-estimate">
                        {actualCount ? " · inkl. Plan" : " · Plan"}
                      </small>
                    )}
                  </h3>
                  <strong className={value < 0 ? "jobs-loss" : ""}>
                    {rows.length ? currency.format(value) : "–"}
                  </strong>
                </div>
              </div>
            ))}
          </div>
          {rows.length === 0 ? (
            <div className="jobs-empty">
              <House size={30} aria-hidden="true" />
              <strong>Keine Einsätze {daily ? "an diesem Tag" : "in diesem Monat"}</strong>
              {daily && jobs.length > 0 && (
                <Button variant="outline" onClick={() => setDaily(false)}>
                  Ganzen Monat anzeigen
                </Button>
              )}
              {chosen !== today && (
                <Button
                  variant="link"
                  onClick={() => {
                    setDate(today);
                    setSite("");
                    setStatus("all");
                  }}
                >
                  Zum aktuellen {daily ? "Tag" : "Monat"}
                </Button>
              )}
            </div>
          ) : (
            <>
              <div className="jobs-mobile-sort">
                <BranchSelect
                  ariaLabel="Sortierung"
                  branches={columns.map(([key, title]) => ({
                    id: key,
                    name: "Sortieren nach " + title,
                  }))}
                  value={sort}
                  onValueChange={(key) => {
                    setSort(key as Sort);
                    setDesc(key !== "site");
                  }}
                />
                <Button
                  aria-label={desc ? "Aufsteigend sortieren" : "Absteigend sortieren"}
                  size="icon"
                  variant="outline"
                  onClick={() => setDesc(!desc)}
                >
                  {desc ? <ArrowDown /> : <ArrowUp />}
                </Button>
              </div>
              <div className="jobs-list">
                <div className="jobs-grid jobs-head">
                  {columns.map(([key, title]) => (
                    <button
                      key={key}
                      onClick={() => {
                        setSort(key);
                        setDesc(key === sort ? !desc : key !== "site");
                      }}
                      aria-label={
                        title +
                        " sortieren" +
                        (key === sort ? (desc ? ", absteigend" : ", aufsteigend") : "")
                      }
                    >
                      {title}
                      {key === sort ? desc ? <ArrowDown /> : <ArrowUp /> : <ArrowUpDown />}
                    </button>
                  ))}
                </div>
                {rows.map(({ job, contribution, hours, revenue, cost, perHour }) => {
                  const expanded = open === job.id;
                  const covered = coveredBySeries(job);
                  return (
                    <article key={job.id}>
                      <button
                        className="jobs-grid jobs-row"
                        onClick={() => {
                          setSavedHours(null);
                          setOpen(expanded ? "" : job.id);
                        }}
                        aria-expanded={expanded}
                        aria-controls={expanded ? "job-" + job.id : undefined}
                      >
                        <span className="jobs-place">
                          {expanded ? <ChevronUp /> : <ChevronDown />}
                          <House />
                          <span>
                            <strong>{job.site}</strong>
                            <span>{job.task}</span>
                            <small>
                              {!daily && displayDay(job.date) + " · "}
                              {job.actual ? "Ist" : "Plan"}
                              {job.series && " · Serie"}
                            </small>
                          </span>
                        </span>
                        <span>
                          <small>Stunden</small>
                          {hoursLabel(hours)}
                        </span>
                        <span>
                          <small>Umsatz</small>
                          {currency.format(revenue)}
                          {covered && <small>Im Serienumsatz enthalten</small>}
                        </span>
                        <span>
                          <small>Kosten</small>
                          {currency.format(cost)}
                        </span>
                        <span
                          className={
                            covered ? undefined : contribution < 0 ? "jobs-loss" : "jobs-gain"
                          }
                        >
                          <small>Deckungsbeitrag</small>
                          <b>
                            {!covered && contribution < 0 && <TriangleAlert size={16} />}
                            {currency.format(contribution)}
                          </b>
                        </span>
                        <span className={!covered && contribution < 0 ? "jobs-loss" : ""}>
                          <small>Pro Stunde</small>
                          {money(perHour)}
                        </span>
                      </button>
                      {expanded && (
                        <JobDetails key={job.version} job={job}>
                          <WorkHoursNotice
                            warnings={
                              savedHours?.id === job.id
                                ? savedHours.warnings
                                : knownDayWarnings(
                                    job.date,
                                    (job.actual ?? job.plan).labor,
                                    jobs,
                                    job.id,
                                  )
                            }
                          />
                          {!readOnly && (
                            <JobActions
                              job={job}
                              today={today}
                              onEdit={(mode) => edit(job, mode)}
                              saving={saving}
                              onEndSeries={
                                job.series
                                  ? async () => {
                                      if (!job.series) return;
                                      await save({
                                        kind: "endSeries",
                                        id: job.series.id,
                                        version: job.series.version,
                                        from: job.date,
                                      });
                                      setOpen("");
                                      showSaved();
                                    }
                                  : undefined
                              }
                              onCancel={async () => {
                                await save({
                                  kind: "cancel",
                                  id: job.id,
                                  version: job.version,
                                  ...(job.series && { series: job.series, date: job.date }),
                                });
                                setOpen("");
                                showSaved();
                              }}
                            />
                          )}
                        </JobDetails>
                      )}
                    </article>
                  );
                })}
              </div>
              <div className="jobs-foot">
                <Info size={17} />
                <p>
                  Die Übersicht nutzt Ist-Werte, bei offenen Einsätzen die Planwerte. Der
                  Deckungsbeitrag ist der Nettoumsatz abzüglich der Einsatzkosten, vor Gemeinkosten.
                  „Pro Stunde“ bezieht sich auf die Summe aller Personalstunden.
                </p>
              </div>
            </>
          )}
        </>
      )}
    </div>
  );
}
