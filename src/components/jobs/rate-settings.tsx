import { useId, useImperativeHandle, useRef, useState, type Ref } from "react";
import { Calculator, ChevronDown } from "lucide-react";
import { CompanyLink } from "@/components/admin-company-view";
import { Button } from "@/components/ui/button";
import { useJobs } from "@/hooks/use-jobs";
import { calculateRate, hoursLabel, money, parseNumber, type RateConfig } from "@/lib/jobs";
import { clearSaveNotice, showSaved } from "@/lib/save-notice";
import "./rate-settings.css";

export type RateEditor = { savePending: () => Promise<boolean> };
type Props = { companyId: string; disabled: boolean; readOnly: boolean; ref: Ref<RateEditor> };

const labels = {
  manual: "Personalkosten je Einsatzstunde (€)",
  gross: "Monatlicher Bruttolohn (€)",
  hourlyGross: "Bruttolohn je Stunde (€)",
  total: "Monatliche Arbeitgeberkosten (€)",
  surcharge: "Arbeitgeberzuschlag (%)",
  weekly: "Wochenstunden",
  vacation: "Urlaubstage pro Jahr",
};
type Field = keyof typeof labels;
type Draft = Record<Field, string> & {
  mode: RateConfig["mode"];
  hourly: boolean;
  weekMask: number;
  version: number;
};
const dayLabels = ["Mo", "Di", "Mi", "Do", "Fr", "Sa", "So"];
function initialDraft(config: RateConfig | null, version: number): Draft {
  const format = (n?: number) => (n === undefined ? "" : String(n).replace(".", ","));
  return {
    version,
    mode: config?.mode ?? "gross",
    hourly: config?.hourlyGross !== undefined,
    manual: format(config?.manual),
    gross: format(config?.mode === "gross" ? config.monthly : undefined),
    hourlyGross: format(config?.hourlyGross),
    total: format(config?.mode === "total" ? config.monthly : undefined),
    weekly: format(config?.weekly ?? 40),
    surcharge: format(config?.surcharge ?? 25),
    weekMask: config?.weekMask ?? (config?.daysPerWeek ? (1 << config.daysPerWeek) - 1 : 31),
    vacation: format(config?.vacation ?? 30),
  };
}
function parseField(key: Field, value: string) {
  const n = parseNumber(value);
  if (n === null || n > 1_000_000) return null;
  if (key === "surcharge") return n <= 1000 ? n : null;
  if (key === "vacation") return Number.isInteger(n) && n <= 366 ? n : null;
  return n > 0 && (key !== "weekly" || n <= 168) ? n : null;
}
function readConfig(d: Draft): RateConfig | null {
  const pay = d.mode === "gross" && d.hourly ? "hourlyGross" : d.mode;
  const amount = parseField(pay, d[pay]);
  if (amount === null) return null;
  if (pay === "manual") return { mode: "manual", manual: amount };
  const weekly = parseField("weekly", d.weekly),
    vacation = parseField("vacation", d.vacation);
  const surcharge = parseField("surcharge", d.surcharge);
  if (
    weekly === null ||
    vacation === null ||
    !d.weekMask ||
    (d.mode === "gross" && surcharge === null)
  )
    return null;
  return {
    mode: d.mode,
    weekly,
    weekMask: d.weekMask,
    vacation,
    ...(pay === "hourlyGross" ? { hourlyGross: amount } : { monthly: amount }),
    ...(d.mode === "gross" ? { surcharge: surcharge! } : {}),
  };
}

export function RateSettings({ ref, companyId, disabled, readOnly }: Props) {
  // Lazy first load. Collapsing keeps unsaved changes for "Alle Änderungen speichern".
  const [open, setOpen] = useState<boolean | null>(null);
  const id = useId();
  return (
    <section className={`setup-card metric-group rate-settings ${open ? "on" : ""}`}>
      <div className="setup-card-head">
        <span className="branch-pin">
          <Calculator aria-hidden="true" />
        </span>
        <div>
          <h2>
            <button
              type="button"
              aria-expanded={!!open}
              aria-controls={id}
              onClick={() => setOpen(!open)}
            >
              Personalkosten <ChevronDown size={20} aria-hidden="true" />
            </button>
          </h2>
          <p>
            {readOnly
              ? "Standardstundensatz des Unternehmens."
              : "Was kostet eine Einsatzstunde Ihres Teams?"}
          </p>
        </div>
      </div>
      <div id={id} hidden={!open}>
        {(readOnly ? open : open !== null) && (
          <RateForm
            companyId={companyId}
            disabled={disabled}
            readOnly={readOnly}
            ref={ref}
            reveal={() => setOpen(true)}
          />
        )}
      </div>
    </section>
  );
}

function RateForm({ ref, companyId, disabled, readOnly, reveal }: Props & { reveal: () => void }) {
  const { data, loading, saving, error, reload, save } = useJobs(companyId);
  const id = useId();
  const [draft, setDraft] = useState<Draft | null>(null);
  const [message, setMessage] = useState("");
  const busy = useRef(false);
  const current = draft ?? initialDraft(data?.config ?? null, data?.configVersion ?? 0);
  const { mode } = current;
  const auto = mode !== "manual";
  const config = readConfig(current);
  const calendar = data?.calendar;
  const result = config && calculateRate(config, calendar);
  const [details, setDetails] = useState(false);
  const payField = mode === "gross" && current.hourly ? "hourlyGross" : mode;

  function change(patch: Partial<Draft>) {
    setDraft({ ...current, ...patch });
    setMessage("");
  }

  async function savePending() {
    if (readOnly || !draft) return false;
    if (busy.current || saving) throw new Error("Die Personalkosten werden gerade gespeichert.");
    try {
      if (!data || data.companyId !== companyId || error)
        throw new Error("Bitte laden Sie die Personalkosten erneut.");
      if (!config)
        throw new Error("Bitte prüfen Sie die markierten Angaben zu den Personalkosten.");
      if (!result)
        throw new Error(
          "Bitte prüfen Sie Arbeitstage, Wochenstunden und Urlaubstage unter „Planwerte anpassen“.",
        );
      busy.current = true;
      await save({ kind: "rate", config, version: draft.version });
      setDraft(null);
      setMessage("");
      return true;
    } catch (reason) {
      reveal();
      const text =
        reason instanceof Error
          ? reason.message
          : "Personalkosten konnten nicht gespeichert werden.";
      setMessage(text);
      throw new Error(text);
    } finally {
      busy.current = false;
    }
  }

  useImperativeHandle(ref, () => ({ savePending }));

  if (error || (data && data.companyId !== companyId))
    return (
      <div className="rate-tools">
        <p role="alert" className="field-error">
          {error || "Personalkosten nicht verfügbar."}
        </p>
        <Button type="button" variant="outline" onClick={reload}>
          Erneut versuchen
        </Button>
      </div>
    );
  if (!data || loading) return <p role="status">Personalkosten werden geladen …</p>;

  const preview = (
    <dl className="rate-preview" aria-live="polite">
      <div>
        <dt>Geschätzte Kosten je Einsatzstunde</dt>
        <dd>{result ? money(result.rate) : "–"}</dd>
      </div>
    </dl>
  );
  if (readOnly) {
    return (
      <div className="rate-form">
        {data.config ? (
          <>
            <strong>
              {mode === "manual"
                ? "Manuell vorgegebener Stundensatz"
                : mode === "total"
                  ? "Aus den Arbeitgeberkosten berechnet"
                  : "Aus dem Bruttolohn berechnet"}
            </strong>
            <dl className="rate-preview">
              <div>
                <dt>Kosten je Einsatzstunde</dt>
                <dd>{data.rate == null ? "–" : money(data.rate)}</dd>
              </div>
            </dl>
            {auto && (
              <p className="rate-hint">
                {labels[payField]} · {current[payField]} € · {current.weekly} Wochenstunden
                {mode === "gross" && ` · ${current.surcharge} % Arbeitgeberzuschlag`}
              </p>
            )}
          </>
        ) : (
          <p>Kein Unternehmensstandard hinterlegt.</p>
        )}
        <p className="rate-hint">
          <CompanyLink className="underline underline-offset-2" to="/team">
            Individuelle Stundensätze im Team ansehen
          </CompanyLink>
        </p>
      </div>
    );
  }

  function field(key: Field) {
    const invalid = (!!message || current[key] !== "") && parseField(key, current[key]) === null;
    return (
      <div key={key} className="setup-field">
        <label htmlFor={id + key}>{labels[key]}</label>
        <input
          id={id + key}
          value={current[key]}
          maxLength={14}
          inputMode={key === "vacation" ? "numeric" : "decimal"}
          aria-invalid={invalid}
          onChange={(e) => change({ [key]: e.target.value })}
        />
      </div>
    );
  }

  function option(value: RateConfig["mode"], label: string) {
    return (
      <label>
        <input
          type="radio"
          name={id}
          checked={value === mode}
          onChange={() => change({ mode: value })}
        />
        {label}
      </label>
    );
  }

  return (
    <form
      className="rate-form"
      autoComplete="off"
      onSubmit={(event) => {
        event.preventDefault();
        if (disabled || busy.current || saving) return;
        clearSaveNotice();
        void savePending().then(
          (changed) => {
            if (changed) showSaved();
          },
          () => {
            /* displayed inline */
          },
        );
      }}
    >
      <fieldset disabled={disabled || saving}>
        <legend className="sr-only">Stundensatz des Teams</legend>
        <div className="rate-grid">
          {field(payField)}
          {auto && field("weekly")}
        </div>
        {preview}
        <p className="rate-hint">
          {auto
            ? `${mode === "gross" ? current.surcharge + " % Arbeitgeberzuschlag · " : ""}${current.vacation} Urlaubstage · ${calendar?.year ?? ""} · ${calendar?.sites.length === 1 ? calendar.sites[0]!.name : calendar?.sites.length ? "Durchschnitt Ihrer Standorte" : "Bundesweiter Kalender"}`
            : "Dieser Satz gilt für neue Einsätze."}
        </p>
        <Button
          type="button"
          variant="branch"
          className="rate-disclose"
          aria-expanded={details}
          onClick={() => setDetails(!details)}
        >
          Planwerte anpassen <ChevronDown size={16} aria-hidden="true" />
        </Button>
        {details && (
          <div className="rate-detail">
            <div className="rate-options">
              {option("gross", "Bruttolohn")}
              {option("manual", "Bekannten Stundensatz verwenden")}
              {option("total", "Gesamte Arbeitgeberkosten")}
            </div>
            {mode === "gross" && (
              <div className="rate-options">
                <label>
                  <input
                    type="radio"
                    name={id + "unit"}
                    checked={!current.hourly}
                    onChange={() => change({ hourly: false })}
                  />
                  Bruttolohn pro Monat
                </label>
                <label>
                  <input
                    type="radio"
                    name={id + "unit"}
                    checked={current.hourly}
                    onChange={() => change({ hourly: true })}
                  />
                  Bruttolohn pro Stunde
                </label>
              </div>
            )}
            {auto && (
              <>
                <div className="rate-grid">
                  {mode === "gross" && field("surcharge")}
                  {field("vacation")}
                </div>
                <fieldset className="rate-days">
                  <legend>Reguläre Arbeitstage</legend>
                  {dayLabels.map((label, i) => (
                    <label key={label}>
                      <input
                        type="checkbox"
                        checked={!!(current.weekMask & (1 << i))}
                        onChange={() => change({ weekMask: current.weekMask ^ (1 << i) })}
                      />
                      {label}
                    </label>
                  ))}
                </fieldset>
                <p className="rate-hint">
                  Der Zuschlag ist ein Planwert. TNC verteilt die Jahreskosten auf die geplanten
                  Einsatzstunden. Urlaub und bundeslandweite Feiertage zählen nur auf regulären
                  Arbeitstagen.
                </p>
                {calendar &&
                  (calendar.sites.length === 0 ||
                    calendar.sites.some((s) => ["DE", "BY", "SN", "TH"].includes(s.region))) && (
                    <p className="rate-hint">
                      {calendar.sites.some((s) => s.region === "DE")
                        ? "Bei Standorten ohne eindeutiges Bundesland gilt der bundesweite Kalender. "
                        : ""}
                      Der Planwert berücksichtigt bundesweit und landesweit geltende Feiertage.
                    </p>
                  )}
                {result && (
                  <p className="rate-hint">
                    {money(result.annual)} Jahreskosten · {hoursLabel(result.productiveHours)}{" "}
                    geplante Einsatzzeit
                  </p>
                )}
              </>
            )}
          </div>
        )}
        {message && (
          <p role="alert" className="field-error">
            {message}
          </p>
        )}
        <div className="rate-tools">
          {draft && (
            <Button
              type="button"
              variant="outline"
              onClick={() => {
                setMessage("");
                setDraft(null);
              }}
            >
              Änderungen verwerfen
            </Button>
          )}
          <Button type="submit" variant="gold" disabled={!draft || disabled || saving}>
            {saving ? "Wird gespeichert …" : "Personalkosten speichern"}
          </Button>
        </div>
      </fieldset>
    </form>
  );
}
