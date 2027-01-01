import { useState, type ReactNode } from "react";
import {
  Calculator,
  Check,
  LockKeyhole,
  Package,
  Pencil,
  Settings,
  Trash2,
  TriangleAlert,
  UsersRound,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  displayDay,
  seriesDays,
  stateNames,
  coveredBySeries,
  expenseLabels,
  hoursLabel,
  lineCost,
  laborCost,
  money,
  summarize,
  type Job,
  type Estimate,
} from "@/lib/jobs";

export function CostWarning({ amount, planned }: { amount: number; planned: boolean }) {
  if (amount >= 0) return null;
  return (
    <div className="jobs-warning">
      <TriangleAlert aria-hidden="true" size={20} />
      {money(-amount)} fehlen {planned ? "laut Plan " : ""}zur Kostendeckung.
    </div>
  );
}

function Breakdown({ value }: { value: Estimate }) {
  const sums = summarize(value);
  return (
    <div className="jobs-breakdown">
      <section>
        <h3>
          <UsersRound />
          Team · {money(sums.personnel)}
        </h3>
        {value.labor.map((person) => (
          <div key={person.employeeId}>
            <span>
              {person.name}
              <small>
                {hoursLabel(person.hours)}
                {person.flat ? " · Pauschale je Einsatz" : " × " + money(person.rate)}
              </small>
            </span>
            <strong>{money(laborCost(person))}</strong>
          </div>
        ))}
      </section>
      {[true, false].map((material) => {
        const items = value.expenses.filter((item) => (item.kind === "material") === material);
        return (
          <section key={String(material)}>
            <h3>
              {material ? <Package /> : <Settings />}
              {material ? "Material" : "Weitere Kosten"} ·{" "}
              {money(material ? sums.material : sums.equipment + sums.travel + sums.other)}
            </h3>
            {!items.length && <p>Keine Positionen</p>}
            {items.map((item, i) => (
              <div key={i}>
                <span>
                  {item.name}
                  <small>
                    {!material &&
                      item.name !== expenseLabels[item.kind] &&
                      expenseLabels[item.kind] + " · "}
                    {item.quantity.toLocaleString("de-DE")} × {money(item.price)}
                  </small>
                </span>
                <strong>{money(lineCost(item.quantity, item.price))}</strong>
              </div>
            ))}
          </section>
        );
      })}
    </div>
  );
}

function Comparison({ plan, actual }: { plan: Estimate; actual: Estimate }) {
  const before = summarize(plan),
    after = summarize(actual);
  const rows: [string, number, number, boolean?][] = [
    ["Personalstunden", before.hours, after.hours],
    ["Umsatz netto", plan.revenue, actual.revenue],
    ["Personal", before.personnel, after.personnel, true],
    ["Material", before.material, after.material, true],
    ["Geräte", before.equipment, after.equipment, true],
    ["Fahrzeug", before.travel, after.travel, true],
    ["Sonstiges", before.other, after.other, true],
    ["Einsatzkosten", before.cost, after.cost, true],
    ["Deckungsbeitrag", before.contribution, after.contribution],
    ["Je Personalstunde", before.perHour, after.perHour],
  ];
  return (
    <section className="jobs-comparison">
      <h3>
        <Calculator />
        Plan-Ist-Vergleich
      </h3>
      <table>
        <thead>
          <tr>
            <th scope="col">Kennzahl</th>
            <th scope="col">Plan</th>
            <th scope="col">Ist</th>
            <th scope="col">Ist − Plan</th>
          </tr>
        </thead>
        <tbody>
          {rows.map(([title, p, a, expense], i) => {
            if (i >= 3 && i <= 6 && !p && !a) return null;
            const fmt = i === 0 ? hoursLabel : money;
            const diff = (Math.round(a * 100) - Math.round(p * 100)) / 100;
            const tone =
              i === 0 || !diff ? "" : (expense ? diff > 0 : diff < 0) ? "jobs-loss" : "jobs-gain";
            return (
              <tr key={title} className={i === 8 ? "jobs-contribution" : undefined}>
                <th scope="row">{title}</th>
                <td>{fmt(p)}</td>
                <td>{fmt(a)}</td>
                <td className={tone}>
                  {diff > 0 ? "+" : ""}
                  {fmt(diff)}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </section>
  );
}

export function JobDetails({ job, children }: { job: Job; children?: ReactNode }) {
  const [planned, setPlanned] = useState(false);
  const estimate = planned || !job.actual ? job.plan : job.actual;
  return (
    <div className="jobs-details" id={"job-" + job.id}>
      {job.series && (
        <p>
          <strong>Einsatzserie</strong> · {seriesDays(job.series.weekMask)} · ab{" "}
          {displayDay(job.series.start)} ·{" "}
          {job.series.end ? "bis " + displayDay(job.series.end) : "unbefristet"}
          {job.series.skipHolidays && " · ohne Feiertage in " + stateNames[job.series.region ?? ""]}
          {job.series.revenueMode === "monthly" &&
            " · Monatlicher Umsatz beim ersten Einsatz des Monats"}
          {job.series.revenueMode === "once" &&
            " · Einmaliger Umsatz beim ersten Einsatz der Serie"}
        </p>
      )}
      {coveredBySeries(job) ? (
        <p>Die Einnahmen für diesen Termin sind im Serienumsatz enthalten.</p>
      ) : (
        <CostWarning amount={summarize(estimate).contribution} planned={planned || !job.actual} />
      )}
      {job.actual && (
        <div className="jobs-detail-switch">
          <strong>Kosten im Detail</strong>
          <div className="jobs-toggle">
            <button aria-pressed={planned} onClick={() => setPlanned(true)}>
              Plan
            </button>
            <button aria-pressed={!planned} onClick={() => setPlanned(false)}>
              Ist
            </button>
          </div>
        </div>
      )}
      <Breakdown value={estimate} />
      {job.actual && <Comparison plan={job.plan} actual={job.actual} />}
      {children}
    </div>
  );
}

type ActionProps = {
  job: Job;
  today: string;
  onEdit: (mode: "plan" | "actual") => void;
  onCancel: () => Promise<void>;
  onEndSeries?: (() => Promise<void>) | undefined;
  saving: boolean;
};
export function JobActions({ job, today, onEdit, onCancel, onEndSeries, saving }: ActionProps) {
  const [confirm, setConfirm] = useState<"one" | "series" | null>(null);
  const [error, setError] = useState("");
  const closed = job.date.slice(0, 7) < today.slice(0, 7);
  return (
    <>
      {error && (
        <p role="alert" className="field-error">
          {error}
        </p>
      )}
      <div className="jobs-actions">
        {closed ? (
          <span>
            <LockKeyhole size={15} /> Monat abgeschlossen
          </span>
        ) : confirm ? (
          <>
            <span>
              {confirm === "series"
                ? "Alle offenen Einsätze dieser Serie ab " +
                  displayDay(job.date) +
                  " streichen? Bereits erfasste Ist-Werte bleiben erhalten."
                : "Plan für „" + job.site + "“ am " + displayDay(job.date) + " verwerfen?"}
            </span>
            <Button variant="outline" disabled={saving} onClick={() => setConfirm(null)}>
              Zurück
            </Button>
            <Button
              variant="destructive"
              disabled={saving}
              onClick={async () => {
                setError("");
                try {
                  if (confirm === "series" && onEndSeries) await onEndSeries();
                  else await onCancel();
                  setConfirm(null);
                } catch (reason) {
                  setError(
                    reason instanceof Error
                      ? reason.message
                      : "Der Plan konnte nicht entfernt werden.",
                  );
                }
              }}
            >
              {confirm === "series" ? "Serie beenden" : "Plan verwerfen"}
            </Button>
          </>
        ) : (
          <>
            {!job.actual && (
              <>
                <Button variant="ghost" disabled={saving} onClick={() => setConfirm("one")}>
                  <Trash2 />
                  {job.series ? "Nur diesen Termin verwerfen" : "Plan verwerfen"}
                </Button>
                <Button variant="outline" disabled={saving} onClick={() => onEdit("plan")}>
                  <Pencil />
                  Plan bearbeiten
                </Button>
              </>
            )}
            {onEndSeries && job.series && (!job.series.end || job.date <= job.series.end) && (
              <Button variant="outline" disabled={saving} onClick={() => setConfirm("series")}>
                Serie ab diesem Termin beenden
              </Button>
            )}
            {job.date > today ? (
              <span>Ist-Werte ab {displayDay(job.date)}</span>
            ) : (
              <Button variant="gold" disabled={saving} onClick={() => onEdit("actual")}>
                <Check />
                {job.actual ? "Ist-Werte bearbeiten" : "Ist-Werte erfassen"}
              </Button>
            )}
          </>
        )}
      </div>
    </>
  );
}
