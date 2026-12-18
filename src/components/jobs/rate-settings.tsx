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

type Field = Exclude<keyof RateConfig, "mode" | "monthly"> | "gross" | "total";
type Draft = Record<Field, string> & { mode: RateConfig["mode"]; version: number };
const timeFields = ["weekly", "daysPerWeek", "vacation", "holidays", "sick", "otherHours"] as const;
const labels: Record<Field, string> = {
  manual: "Personalkosten je Einsatzstunde (€)",
  gross: "Monatliches Bruttogehalt (€)",
  total: "Monatliche Arbeitgeberkosten (€)",
  surcharge: "Arbeitgebernebenkosten (%)",
  weekly: "Wochenstunden",
  daysPerWeek: "Arbeitstage pro Woche",
  vacation: "Urlaubstage pro Jahr",
  holidays: "Feiertage an Arbeitstagen pro Jahr",
  sick: "Ø Krankheitstage pro Jahr",
  otherHours: "Sonstige Ausfallstunden pro Jahr",
};

function initialDraft(config: RateConfig | null, version: number): Draft {
  const format = (n?: number) => (n === undefined ? "" : String(n).replace(".", ","));
  return {
    version,
    mode: config?.mode ?? "manual",
    manual: format(config?.manual),
    gross: config?.mode === "gross" ? format(config.monthly) : "",
    total: config?.mode === "total" ? format(config.monthly) : "",
    surcharge: format(config?.surcharge),
    weekly: format(config?.weekly),
    daysPerWeek: format(config?.daysPerWeek ?? 5),
    vacation: format(config?.vacation),
    holidays: format(config?.holidays),
    sick: format(config?.sick),
    otherHours: format(config?.otherHours ?? 0),
  };
}

function isDays(key: Field) {
  return ["daysPerWeek", "vacation", "holidays", "sick"].includes(key);
}

function parseField(key: Field, value: string) {
  const n = parseNumber(value);
  if (n === null || n < 0 || (isDays(key) && !Number.isInteger(n))) return null;
  if (n === 0 && ["manual", "gross", "total", "daysPerWeek", "weekly"].includes(key)) return null;
  if (isDays(key) && n > (key === "daysPerWeek" ? 7 : 366)) return null;
  if (key === "surcharge" && n > 1000) return null;
  if (key === "weekly" && n > 168) return null;
  if (key === "otherHours" && n > 8736) return null;
  if (n > 1_000_000) return null;
  return n;
}

function readConfig(draft: Draft, fields: Field[]): RateConfig | null {
  const config: RateConfig = { mode: draft.mode };
  for (const key of fields) {
    const value = parseField(key, draft[key]);
    if (value === null) return null;
    config[key === "gross" || key === "total" ? "monthly" : key] = value;
  }
  return config;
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
              : "Stundensatz für das Team vorgeben oder berechnen lassen."}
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
  const fields: Field[] = auto
    ? [mode, ...(mode === "gross" ? ["surcharge" as const] : []), ...timeFields]
    : ["manual"];
  const config = readConfig(current, fields);
  const result = config && calculateRate(config);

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
          "Bitte prüfen Sie die Wochenstunden und die Ausfallzeiten. Für Einsätze müssen bezahlte Arbeitsstunden übrig bleiben.",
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
      {auto && (
        <>
          <div>
            <dt>Kosten pro Monat</dt>
            <dd>{result ? money(result.monthly) : "–"}</dd>
          </div>
          <div>
            <dt>Kosten pro Jahr</dt>
            <dd>{result ? money(result.annual) : "–"}</dd>
          </div>
          <div>
            <dt>Einsatzstunden pro Jahr</dt>
            <dd>{result ? hoursLabel(result.productiveHours) : "–"}</dd>
          </div>
        </>
      )}
      <div>
        <dt>Je Einsatzstunde</dt>
        <dd>{result ? money(result.rate) : "–"}</dd>
      </div>
    </dl>
  );

  if (readOnly) {
    return (
      <div className="rate-form">
        {!data.config ? (
          <p>Kein Unternehmensstandard hinterlegt.</p>
        ) : (
          <>
            <strong>
              {mode === "manual"
                ? "Manuell vorgegebener Stundensatz"
                : mode === "gross"
                  ? "Aus dem Bruttogehalt berechnet"
                  : "Aus den Arbeitgeberkosten berechnet"}
            </strong>
            {preview}
            {auto && (
              <dl className="rate-grid mt-4">
                {fields.map((key) => (
                  <div key={key}>
                    <dt className="text-sm">{labels[key]}</dt>
                    <dd className="font-semibold">{current[key]}</dd>
                  </div>
                ))}
              </dl>
            )}
          </>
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
          inputMode={isDays(key) ? "numeric" : "decimal"}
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
        <legend>Wie legen Sie den Stundensatz fest?</legend>
        <div className="rate-options">
          {option("manual", "Selbst vorgeben")}
          {option("gross", "Aus Bruttogehalt berechnen")}
          {option("total", "Aus Arbeitgeberkosten berechnen")}
        </div>
        <div className="rate-grid">{fields.map(field)}</div>
        {auto && (
          <p className="rate-hint">
            {mode === "gross"
              ? "Verwenden Sie den prozentualen Zuschlag aus Ihrer Lohnbuchhaltung."
              : "Die Arbeitgeberkosten enthalten bereits alle Lohnnebenkosten."}{" "}
            Die Berechnung nutzt 52 Wochen abzüglich der angegebenen Ausfallzeiten. Tage werden mit
            der durchschnittlichen täglichen Arbeitszeit angesetzt.
          </p>
        )}
        {preview}
        <p className="rate-hint">
          Der gespeicherte Satz gilt für neue Einsätze. Abweichende Sätze legen Sie im Team fest.
        </p>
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
