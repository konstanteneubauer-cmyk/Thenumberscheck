import { useRef, useState, type FormEvent } from "react";
import { BriefcaseBusiness, ChevronDown, Pencil, Save, UserPlus } from "lucide-react";
import { useAdminCompanyView } from "@/components/admin-company-view";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Button } from "@/components/ui/button";
import { useJobs } from "@/hooks/use-jobs";
import { money, type Employee, type JobData } from "@/lib/jobs";
import { clearSaveNotice, showSaved } from "@/lib/save-notice";
import { readerName, type TeamReader } from "@/lib/team-access";
import { EmployeePayFields, employeeCosts, employeePayDraft } from "./rate-settings";
import "./staff.css";

type StaffProps = {
  companyId: string;
  readers?: TeamReader[];
  onEditingChange?: (editing: boolean) => void;
  setup?: boolean;
  onRosterChange?: () => void;
};

export function StaffSection(props: StaffProps) {
  const view = useAdminCompanyView();
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState<Employee | null>(null);
  function edit(person: Employee | null) {
    setEditing(person);
    props.onEditingChange?.(!!person);
  }
  if (view && (!view.canReadJobs || view.companyId !== props.companyId)) return null;
  return (
    <section className="team-list staff" aria-labelledby="staff-heading">
      <h2 id="staff-heading">
        <button
          type="button"
          aria-expanded={open}
          disabled={!!editing}
          onClick={() => setOpen(!open)}
        >
          <BriefcaseBusiness aria-hidden="true" size={22} />
          {props.setup ? "Mitarbeitende und Personalkosten" : "Mitarbeitende und Kosten"}
          <ChevronDown aria-hidden="true" size={20} />
        </button>
      </h2>
      {open && <StaffContent {...props} readOnly={!!view} editing={editing} edit={edit} />}
    </section>
  );
}

function StaffContent({
  companyId,
  readers,
  readOnly,
  onRosterChange,
  editing,
  edit,
}: StaffProps & {
  readOnly: boolean;
  editing: Employee | null;
  edit: (p: Employee | null) => void;
}) {
  const { data, error, reload, save, saving } = useJobs(companyId);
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
    (readers ?? []).filter((r) => r.active && !r.revoked_at).map((r) => [r.user_id, r]),
  );
  const sorted = [...data.employees].sort(
    (a, b) => Number(a.archived) - Number(b.archived) || a.name.localeCompare(b.name, "de"),
  );
  return (
    <>
      <div className="staff-bar">
        <strong>{sorted.filter((person) => !person.archived).length} Mitarbeitende</strong>
        {!readOnly && !editing && (
          <Button
            type="button"
            variant="gold"
            onClick={() =>
              edit({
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
          manageReaders={readers !== undefined}
          readers={active}
          saving={saving}
          close={() => edit(null)}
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
          const rate = person.rate;
          return (
            <div className="staff-row" key={person.id}>
              <div>
                <strong>{person.name}</strong>
                {person.role && <small>{person.role}</small>}
              </div>
              <span>
                {person.archived
                  ? "Archiviert"
                  : person.readerId && (readers === undefined || active.has(person.readerId))
                    ? "Mit Ablesezugang"
                    : "Ohne Ablesezugang"}
              </span>
              <div>
                {rate === null ? (
                  <strong className="field-error">Kosten noch festlegen</strong>
                ) : (
                  <strong>
                    {money(rate)} {person.pay?.mode === "flat" ? "/ Einsatz" : "/ h"}
                  </strong>
                )}
                <small>
                  {person.pay?.mode === "gross"
                    ? "Aus Bruttolohn berechnet"
                    : person.pay?.mode === "flat"
                      ? "Pauschale"
                      : person.rate !== null
                        ? "Persönlicher Stundensatz"
                        : ""}
                </small>
              </div>
              {!readOnly && (
                <Button
                  type="button"
                  variant="gold"
                  aria-label={person.name + " bearbeiten"}
                  onClick={() => edit(person)}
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
  return [readerName(reader) || "Ablesezugang", reader.branch_name, suffix]
    .filter(Boolean)
    .join(" · ");
}

function StaffEditor({
  initial,
  manageReaders,
  data,
  readers,
  saving,
  close,
  onSave,
}: {
  initial: Employee;
  manageReaders: boolean;
  data: JobData;
  readers: Map<string, TeamReader>;
  saving: boolean;
  close: () => void;
  onSave: (employee: Employee) => Promise<JobData>;
}) {
  const [name, setName] = useState(initial.name);
  const [role, setRole] = useState(initial.role);
  const [readerId, setReaderId] = useState(initial.readerId ?? "");
  const [payDraft, setPayDraft] = useState(() => employeePayDraft(initial));
  const [archived, setArchived] = useState(initial.archived);
  const [error, setError] = useState("");
  const busy = useRef(false);
  const taken = new Set(data.employees.filter((e) => e.id !== initial.id).map((e) => e.readerId));
  const options = [...readers.values()].filter((r) => !taken.has(r.user_id));
  const activeId = !manageReaders || readers.has(readerId) ? readerId : "";
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (busy.current || saving) return;
    clearSaveNotice();
    if (!name.trim()) return setError("Bitte einen Namen eingeben.");
    const costs = employeeCosts(payDraft, data.calendar);
    if (!costs && !(archived && initial.rate === null && !initial.pay)) {
      return setError("Bitte prüfen Sie die persönlichen Kosten und die gewählte Berechnung.");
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
        ...(costs ?? { pay: null, rate: null }),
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
        <legend>
          {initial.version ? "Name und Personaldaten bearbeiten" : "Mitarbeitende hinzufügen"}
        </legend>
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
        <EmployeePayFields draft={payDraft} change={setPayDraft} calendar={data.calendar} />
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
          <p className="personal-wide">
            Dieser Name wird auch beim verknüpften Ablesezugang angezeigt.
          </p>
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
