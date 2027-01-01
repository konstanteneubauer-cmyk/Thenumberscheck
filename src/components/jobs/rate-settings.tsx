import { useId } from "react";
import { ChevronDown } from "lucide-react";
import {
  calculateRate,
  money,
  parseNumber,
  type Employee,
  type PayrollCalendar,
  type RateConfig,
} from "@/lib/jobs";
import "./rate-settings.css";

type PayMode = "hour" | "gross";
const format = (n?: number | null) => (n == null ? "" : String(n).replace(".", ","));
export function employeePayDraft(employee: Employee) {
  const pay = employee.pay;
  const gross = pay?.mode === "gross" ? pay : undefined;
  const mode: PayMode = gross ? "gross" : "hour";
  return {
    mode,
    hourly: format(pay ? null : employee.rate),
    monthly: format(gross?.monthly),
    hourlyGross: format(gross?.hourlyGross),
    perHour: gross?.hourlyGross !== undefined,
    weekly: format(gross?.weekly ?? 40),
    surcharge: format(gross?.surcharge ?? 25),
    vacation: format(gross?.vacation ?? 30),
    weekMask: gross?.weekMask ?? 31,
  };
}
type Draft = ReturnType<typeof employeePayDraft>;
export function employeeCosts(
  d: Draft,
  calendar?: PayrollCalendar,
): Pick<Employee, "pay" | "rate"> | null {
  if (d.mode === "hour") {
    const amount = parseNumber(d.hourly);
    if (amount === null || amount <= 0 || amount > 1_000_000) return null;
    return { pay: null, rate: amount };
  }
  const weekly = parseNumber(d.weekly),
    surcharge = parseNumber(d.surcharge),
    vacation = parseNumber(d.vacation);
  const gross = parseNumber(d.perHour ? d.hourlyGross : d.monthly);
  if (weekly === null || surcharge === null || vacation === null || gross === null) return null;
  const pay: RateConfig & { mode: "gross" } = {
    mode: "gross",
    weekly,
    surcharge,
    vacation,
    weekMask: d.weekMask,
    ...(d.perHour ? { hourlyGross: gross } : { monthly: gross }),
  };
  const calculation = calculateRate(pay, calendar);
  return calculation ? { pay, rate: calculation.rate } : null;
}
export function EmployeePayFields({
  draft,
  change,
  calendar,
}: {
  draft: Draft;
  change: (d: Draft) => void;
  calendar: PayrollCalendar | undefined;
}) {
  const id = useId();
  function patch(values: Partial<Draft>) {
    change({ ...draft, ...values });
  }
  function field(
    key: "monthly" | "hourlyGross" | "hourly" | "weekly" | "vacation" | "surcharge",
    label: string,
  ) {
    return (
      <label>
        {label}
        <input
          inputMode="decimal"
          maxLength={14}
          value={draft[key]}
          onChange={(e) => patch({ [key]: e.target.value })}
        />
      </label>
    );
  }
  const result = employeeCosts(draft, calendar);
  const options: [PayMode, string][] = [
    ["hour", "Kosten je Stunde"],
    ["gross", "Aus Bruttolohn berechnen"],
  ];
  return (
    <section className="personal-wide staff-pay" aria-label="Persönliche Kosten">
      <strong>Wie legen Sie die Kosten pro Stunde für diese Person fest?</strong>
      <div className="rate-options">
        {options.map(([mode, label]) => (
          <label key={mode}>
            <input
              type="radio"
              name={id}
              checked={draft.mode === mode}
              onChange={() => patch({ mode })}
            />
            {label}
          </label>
        ))}
      </div>
      {draft.mode === "hour" && field("hourly", "Personalkosten pro Stunde (€)")}
      {draft.mode === "gross" && (
        <>
          <div className="rate-grid">
            {draft.perHour
              ? field("hourlyGross", "Bruttolohn je Stunde (€)")
              : field("monthly", "Monatlicher Bruttolohn (€)")}
            {field("weekly", "Wochenstunden")}
          </div>
          <dl className="rate-preview" aria-live="polite">
            <div>
              <dt>Geschätzte Kosten je Einsatzstunde</dt>
              <dd>{result?.rate ? money(result.rate) : "–"}</dd>
            </div>
          </dl>
          <p className="rate-hint">
            {draft.surcharge} % Arbeitgeberzuschlag · {draft.vacation} Urlaubstage ·{" "}
            {calendar?.year}
          </p>
          <details className="staff-assumptions">
            <summary>
              Planwerte anpassen <ChevronDown size={16} aria-hidden="true" />
            </summary>
            <div className="rate-options">
              {[false, true].map((perHour) => (
                <label key={String(perHour)}>
                  <input
                    type="radio"
                    name={id + "unit"}
                    checked={draft.perHour === perHour}
                    onChange={() => patch({ perHour })}
                  />
                  {perHour ? "Bruttolohn pro Stunde" : "Bruttolohn pro Monat"}
                </label>
              ))}
            </div>
            <div className="rate-grid">
              {field("surcharge", "Arbeitgeberzuschlag (%)")}
              {field("vacation", "Urlaubstage pro Jahr")}
            </div>
            <div className="rate-days" role="group" aria-label="Reguläre Arbeitstage">
              <strong>Reguläre Arbeitstage</strong>
              <br />
              {["Mo", "Di", "Mi", "Do", "Fr", "Sa", "So"].map((s, i) => (
                <label key={s}>
                  <input
                    type="checkbox"
                    checked={!!(draft.weekMask & (1 << i))}
                    onChange={() => patch({ weekMask: draft.weekMask ^ (1 << i) })}
                  />
                  {s}
                </label>
              ))}
            </div>
            <p>
              Der Zuschlag ist ein Planwert. Der Kalender zählt bundes- und landesweite Feiertage
              auf regulären Arbeitstagen. Die Vorschau verwendet den Durchschnitt der hinterlegten
              Standorte.
            </p>
          </details>
        </>
      )}
    </section>
  );
}
