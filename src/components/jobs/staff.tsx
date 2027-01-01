import { useRef, useState, type FormEvent } from "react";
import { BriefcaseBusiness, ChevronDown, Pencil, Save, UserPlus } from "lucide-react";
import { CompanyLink, useAdminCompanyView } from "@/components/admin-company-view";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Button } from "@/components/ui/button";
import { useJobs } from "@/hooks/use-jobs";
import { money, parseNumber, type Employee, type JobData } from "@/lib/jobs";
import { clearSaveNotice, showSaved } from "@/lib/save-notice";
import { readerName, type TeamReader } from "@/lib/team-access";
import "./staff.css";

type StaffProps = { companyId: string; readers: TeamReader[]; onRosterChange?: () => void };

export function StaffSection(props: StaffProps) {
  const view = useAdminCompanyView();
  const [open, setOpen] = useState(false);
  if (view && (!view.canReadJobs || view.companyId !== props.companyId)) return null;
  return (
    <section className="team-list staff" aria-labelledby="staff-heading">
      <h2 id="staff-heading">
        <button type="button" aria-expanded={open} onClick={() => setOpen(!open)}>
          <BriefcaseBusiness aria-hidden="true" size={22} />
          Mitarbeitende und Stundensätze
          <ChevronDown aria-hidden="true" size={20} />
        </button>
      </h2>
      {open && <StaffContent {...props} readOnly={!!view} />}
    </section>
  );
}

function StaffContent({ companyId, readers, readOnly, onRosterChange }: StaffProps & { readOnly: boolean }) {
  const { data, error, reload, save, saving } = useJobs(companyId);
  const [editing, setEditing] = useState<Employee | null>(null);
  if (error || (data && data.companyId !== companyId)) {
    return (
      <div className="staff-bar" role="alert">
        {error || "Die Mitarbeitenden konnten nicht eindeutig zugeordnet werden."}
        <Button type="button" variant="outline" onClick={reload}>
          Erneut versuchen
        </Button>
      </div>
    );
  }
  if (!data)
    return (
      <p className="staff-bar" role="status">
        Mitarbeitende werden geladen …
      </p>
    );
  const active = new Map(
    readers.filter((r) => r.active && !r.revoked_at).map((r) => [r.user_id, r]),
  );
  const sorted = [...data.employees].sort(
    (a, b) => Number(a.archived) - Number(b.archived) || a.name.localeCompare(b.name, "de"),
  );
  return (
    <>
      <div className="staff-bar">
        <div>
          <strong>
            Unternehmensstandard ·{" "}
            {data.rate === null ? "Nicht hinterlegt" : money(data.rate) + " / h"}
          </strong>
          <CompanyLink className="underline underline-offset-2" to="/kennzahlen">
            Unter Kennzahlen {readOnly ? "ansehen" : data.rate === null ? "festlegen" : "ändern"}
          </CompanyLink>
        </div>
        {!readOnly && !editing && (
          <Button
            type="button"
            variant="gold"
            onClick={() =>
              setEditing({
                id: crypto.randomUUID(),
                name: "",
                role: "",
                readerId: null,
                rate: null,
                archived: false,
                version: 0,
              })
            }
          >
            <UserPlus /> Mitarbeitende hinzufügen
          </Button>
        )}
      </div>
      {!readOnly && editing ? (
        <StaffEditor
          initial={editing}
          data={data}
          readers={active}
          saving={saving}
          close={() => setEditing(null)}
          onSave={async (employee) => {
            const updated = await save({ kind: "employee", employee });
            if (editing.readerId || employee.readerId) onRosterChange?.();
            return updated;
          }}
        />
      ) : !sorted.length ? (
        <p className="staff-bar">
          {readOnly
            ? "Für Einsätze sind noch keine Mitarbeitenden hinterlegt."
            : "Für Einsätze können Sie Mitarbeitende mit oder ohne Ablesezugang anlegen."}
        </p>
      ) : (
        sorted.map((person) => {
          const rate = person.rate ?? data.rate;
          return (
            <div className="staff-row" key={person.id}>
              <div>
                <strong>{person.name}</strong>
                {person.role && <small>{person.role}</small>}
              </div>
              <span>
                {person.archived
                  ? "Archiviert"
                  : person.readerId && active.has(person.readerId)
                    ? "Mit Ablesezugang"
                    : "Ohne Ablesezugang"}
              </span>
              <div>
                {rate === null ? (
                  <strong className="field-error">Stundensatz fehlt</strong>
                ) : (
                  <strong>{money(rate)} / h</strong>
                )}
                <small>
                  {person.rate === null ? "Unternehmensstandard" : "Individueller Satz"}
                </small>
              </div>
              {!readOnly && (
                <Button
                  type="button"
                  variant="gold"
                  aria-label={person.name + " bearbeiten"}
                  onClick={() => setEditing(person)}
                >
                  <Pencil /> Bearbeiten
                </Button>
              )}
            </div>
          );
        })
      )}
    </>
  );
}

function readerLabel(reader: TeamReader) {
  const suffix = reader.alias?.split(".")[4];
  return [readerName(reader) || "Ablesezugang", reader.branch_name, suffix].filter(Boolean).join(" · ");
}

function StaffEditor({
  initial,
  data,
  readers,
  saving,
  close,
  onSave,
}: {
  initial: Employee;
  data: JobData;
  readers: Map<string, TeamReader>;
  saving: boolean;
  close: () => void;
  onSave: (employee: Employee) => Promise<JobData>;
}) {
  const [name, setName] = useState(initial.name);
  const [role, setRole] = useState(initial.role);
  const [readerId, setReaderId] = useState(initial.readerId ?? "");
  const [custom, setCustom] = useState(initial.rate !== null);
  const [amount, setAmount] = useState(initial.rate?.toFixed(2).replace(".", ",") ?? "");
  const [archived, setArchived] = useState(initial.archived);
  const [error, setError] = useState("");
  const busy = useRef(false);
  const taken = new Set(data.employees.filter((e) => e.id !== initial.id).map((e) => e.readerId));
  const options = [...readers.values()].filter((r) => !taken.has(r.user_id));
  const activeId = readers.has(readerId) ? readerId : "";
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (busy.current || saving) return;
    clearSaveNotice();
    if (!name.trim()) return setError("Bitte einen Namen eingeben.");
    const rate = custom ? parseNumber(amount) : null;
    if (custom && (rate === null || rate < 0.01 || rate > 1_000_000)) {
      return setError(
        "Bitte einen Stundensatz von 0,01 bis 1.000.000 € mit höchstens zwei Nachkommastellen eingeben.",
      );
    }
    if (activeId && taken.has(activeId))
      return setError("Dieser Ablesezugang ist bereits einer anderen Person zugeordnet.");
    setError("");
    busy.current = true;
    try {
      await onSave({
        ...initial,
        name: name.trim(),
        role: role.trim(),
        rate,
        archived,
        readerId: activeId || null,
      });
      showSaved();
      close();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Speichern fehlgeschlagen.");
    } finally {
      busy.current = false;
    }
  };

  return (
    <form className="staff-editor" onSubmit={submit} onChangeCapture={() => setError("")}>
      <fieldset disabled={saving}>
        <legend>{initial.version ? "Name und Personaldaten bearbeiten" : "Mitarbeitende hinzufügen"}</legend>
        {options.length > 0 && (
          <div className="personal-wide">
            <label htmlFor="staff-reader">Ablesezugang verknüpfen (optional)</label>
            <Select
              value={activeId || "none"}
              disabled={saving}
              onValueChange={(value) => {
                setError("");
                const id = value === "none" ? "" : value;
                if (id && (!name.trim() || name === readerName(readers.get(readerId))))
                  setName(readerName(readers.get(id)));
                setReaderId(id);
              }}
            >
              <SelectTrigger id="staff-reader" className="branch-select-trigger">
                <SelectValue />
              </SelectTrigger>
              <SelectContent className="branch-select-menu staff-choices" align="start">
                <SelectItem value="none">Ohne Ablesezugang</SelectItem>
                {options.map((reader) => (
                  <SelectItem key={reader.user_id} value={reader.user_id}>
                    {readerLabel(reader)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        )}
        <label>
          Name
          <input
            required
            maxLength={120}
            value={name}
            onChange={(event) => setName(event.target.value)}
          />
        </label>
        <label>
          Funktion (optional)
          <input
            maxLength={120}
            placeholder="z. B. Reinigungskraft"
            value={role}
            onChange={(event) => setRole(event.target.value)}
          />
        </label>
        <div className="personal-wide staff-rates">
          <label>
            <input
              type="radio"
              name="staff-rate"
              checked={!custom}
              onChange={() => setCustom(false)}
            />{" "}
            Unternehmensstandard verwenden
          </label>
          <label>
            <input
              type="radio"
              name="staff-rate"
              checked={custom}
              onChange={() => setCustom(true)}
            />{" "}
            Abweichenden Stundensatz festlegen
          </label>
        </div>
        {custom ? (
          <label>
            Personalkosten pro Stunde (€)
            <input
              required
              inputMode="decimal"
              value={amount}
              onChange={(event) => setAmount(event.target.value)}
            />
          </label>
        ) : (
          data.rate === null && (
            <p className="personal-wide field-error">
              Für die Einsatzplanung fehlt noch der Unternehmensstandard unter Kennzahlen.
            </p>
          )
        )}
        {initial.version > 0 && (
          <label className="personal-wide">
            <input
              type="checkbox"
              checked={archived}
              onChange={(event) => setArchived(event.target.checked)}
            />{" "}
            Archivieren und aus der Auswahl für neue Einsätze nehmen
          </label>
        )}
        {activeId && !archived && (
          <p className="personal-wide">Dieser Name wird auch beim verknüpften Ablesezugang angezeigt.</p>
        )}
        {error && (
          <p className="personal-wide field-error" role="alert">
            {error}
          </p>
        )}
        <div className="personal-wide personal-actions">
          <Button type="button" variant="outline" onClick={close}>
            Abbrechen
          </Button>
          <Button type="submit" variant="gold">
            <Save />
            {saving ? "Wird gespeichert …" : "Speichern"}
          </Button>
        </div>
      </fieldset>
    </form>
  );
}
