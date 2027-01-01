import { TriangleAlert } from "lucide-react";
import { displayDay, hoursLabel, type WorkHourWarning } from "@/lib/jobs";

export function WorkHoursNotice({
  warnings,
  editing = false,
}: {
  warnings: WorkHourWarning[];
  editing?: boolean;
}) {
  if (!warnings.length) return null;
  return (
    <div role="alert" className="je-hours-warning">
      <TriangleAlert size={20} aria-hidden="true" />
      <div>
        <strong>Tagesarbeitszeit über 10 Stunden</strong>
        <ul>
          {warnings.map((row) => (
            <li key={row.employeeId}>
              <b>
                {row.name} · {displayDay(row.date)} · {hoursLabel(row.total)} insgesamt
              </b>
              <span>
                {hoursLabel(row.otherHours)} in anderen Einsätzen + {hoursLabel(row.hours)} in
                diesem Einsatz
              </span>
            </li>
          ))}
        </ul>
        {editing && <p>Bitte prüfen Sie die Einsatzplanung. Speichern ist möglich.</p>}
      </div>
    </div>
  );
}
