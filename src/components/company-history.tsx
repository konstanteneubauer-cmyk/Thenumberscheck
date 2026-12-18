import { useAdminCompanyView } from "@/components/admin-company-view";
import { clearSaveNotice, showSaved } from "@/lib/save-notice";
import "./savings.css";
import {
  captureMinute,
  monthClosed,
  readingInstant,
  readingTime,
  type Occurrence,
} from "@/lib/reading-time";
import { ReadingOccurrence } from "./reading-occurrence";
import { Calendar } from "lucide-react";
import { PeriodDropdowns } from "./period-dropdowns";
import { useState, useSyncExternalStore } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Button } from "./ui/button";
import { formatDateDe } from "@/lib/account-auth";
import { loadSiteHistory } from "@/lib/history-pages";
import { useHistoryMonth } from "@/hooks/use-history-month";
import { firstHistoryMonth } from "@/lib/history-window";
import { decimalSum } from "@/lib/decimal-quantity";
import { savingsDay } from "@/lib/savings";
import { recordLevel, type StockLevel } from "@/lib/stock-levels";
import { countedUnit } from "@/lib/material-unit";
import { formatReadingValue, validateReadingAmount } from "@/lib/reading-value";
import { useReadingRefresh } from "@/hooks/use-reading-refresh";
import { notifyReadingDevices, notifyReadingChange } from "@/lib/reading-changes";
import {
  earliestReadingTime,
  fallingMeter,
  readingVersion,
  parseReadingValue,
  readingValueHint,
  validateReading,
  type ReadingType,
} from "@/lib/reader-workspace";
import {
  manageReading,
  UnconfirmedChange,
  readingPhoto,
  type SiteReading,
} from "@/lib/company-readings";

const categories = { strom: "Strom", wasser: "Wasser", betriebsmittel: "Betriebsmittel" } as const;
const monthLabel = (month: string) =>
  new Date(2000, Number(month) - 1).toLocaleString("de-DE", { month: "long" });
const deltaAmount = (value: number, unit: string) =>
  formatReadingValue(value) + " " + countedUnit(value, unit);

// Scoped to the current authenticated page. Transient errors may hide the
// protected history, but must not destroy an in-progress correction.
type HistoryEdit = {
  branch: string;
  original: SiteReading;
  action: "edit" | "delete";
  value: string;
  when: string;
  occurrence: Occurrence;
  note: string;
  resetAcknowledgement?: string;
  pending: UnconfirmedChange | null;
  busy: boolean;
  error: string;
};

// The in-flight write belongs to the page, not a row that can unmount while
// switching tabs, sites or months. Subscribers always see the same lock/result.
export class HistoryEdits {
  private drafts = new Map<string, HistoryEdit>();
  private listeners = new Set<() => void>();
  // Subscribe the list only when a draft opens or closes, not on each edit.
  private open: Pick<HistoryEdit, "branch" | "original">[] = [];
  originals = () => this.open;
  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };
  get(id: string) {
    return this.drafts.get(id);
  }
  set(id: string, value: HistoryEdit | null) {
    const previous = this.drafts.get(id);
    if (value) this.drafts.set(id, value);
    else this.drafts.delete(id);
    if (previous?.original !== value?.original)
      this.open = [...this.drafts.values()].map(({ branch, original }) => ({ branch, original }));
    this.listeners.forEach((listener) => listener());
  }
  keepBranches(available: Set<string>) {
    for (const [id, draft] of this.drafts) if (!available.has(draft.branch)) this.set(id, null);
  }
}

export function CompanyHistory({
  edits,
  site,
  userId,
  companyId,
}: {
  edits: HistoryEdits;
  site: { id: string; name: string };
  userId: string;
  companyId: string;
}) {
  const [type, setType] = useState<ReadingType>("strom");
  const [selectedYear, setYear] = useState("");
  const [selectedMonth, setMonth] = useState("");
  const [limit, setLimit] = useState(30);
  const current = useHistoryMonth();
  const first = firstHistoryMonth(current);
  const earliest = earliestReadingTime(current);
  const client = useQueryClient();
  const history = useQuery({
    queryKey: ["site-readings", userId, companyId, site.id, type],
    queryFn: ({ signal }) => loadSiteHistory(site.id, type, signal),
    refetchInterval: 15000,
  });
  useReadingRefresh(userId, companyId);

  const levels = new Map<string, StockLevel<SiteReading>>();
  const keyOf = (r: SiteReading) =>
    (r.material_id ?? r.reading_type) + ":" + readingInstant(r.recorded_at);
  for (const reading of history.data ?? []) recordLevel(levels, keyOf(reading), reading);
  const conflict = (reading: SiteReading) => levels.get(keyOf(reading))?.reading === null;

  const open = useSyncExternalStore(edits.subscribe, edits.originals);
  // A deleted row is no longer in the history. Preserve its draft separately,
  // never using it as a measurement or inferring deletion from a filtered list.
  const missing = open.filter(
    ({ branch, original }) =>
      branch === site.id &&
      original.reading_type === type &&
      !history.data?.some((row) => row.id === original.id),
  );
  function onChanged() {
    notifyReadingChange();
    notifyReadingDevices(companyId);
    void client.invalidateQueries({
      queryKey: ["site-readings", userId, companyId, site.id],
    });
  }

  // Pair readings before filtering so the first visible delta keeps its opening value.
  const rows = (history.data ?? [])
    .map((reading, index, list) => ({
      older: list[index + 1],
      reading,
      period: savingsDay(new Date(reading.recorded_at)).slice(0, 7),
    }))
    .filter(({ period }) => period >= first && period <= current);
  const year = rows.some((r) => r.period.startsWith(selectedYear)) ? selectedYear : "";
  const inYear = rows.filter((r) => !year || r.period.startsWith(year));
  const month =
    year === selectedYear && inYear.some((r) => r.period.slice(5) === selectedMonth)
      ? selectedMonth
      : "";
  const filtered = inYear.filter((r) => !month || r.period.slice(5) === month);
  return (
    <section className="report-panel">
      <h2>
        {type === "betriebsmittel" ? "Erfassungsverlauf" : "Ableseverlauf"} · {site.name}
      </h2>
      <div className="my-3 flex flex-wrap items-center gap-3">
        <div className="sp-tabs w-fit" role="group" aria-label="Bereich">
          {(Object.keys(categories) as ReadingType[]).map((key) => (
            <button
              type="button"
              className="cursor-pointer"
              key={key}
              aria-pressed={type === key}
              onClick={() => {
                setType(key);
                setYear("");
                setMonth("");
                setLimit(30);
              }}
            >
              {categories[key]}
            </button>
          ))}
        </div>
        {history.isSuccess && (
          <PeriodDropdowns
            periods={rows.map((r) => r.period)}
            month={month || "all"}
            year={year || "all"}
            allowAll
            onChange={(m, y) => {
              setMonth(m === "all" ? "" : m);
              setYear(y === "all" ? "" : y);
              setLimit(30);
            }}
          />
        )}
      </div>
      {history.isError ? (
        <p role="alert">
          Verlauf konnte nicht geladen werden.{" "}
          <Button onClick={() => void history.refetch()}>Erneut versuchen</Button>
        </p>
      ) : history.isPending ? (
        <p role="status">Ablesungen werden geladen …</p>
      ) : (
        <>
          {missing.map(({ original }) => (
            <HistoryEntry
              key={original.id}
              edits={edits}
              series={history.data}
              reading={original}
              branch={site.id}
              earliest={earliest}
              editable={false}
              missing
              delta={null}
              conflict={false}
              onChanged={onChanged}
            />
          ))}
          {!filtered.length && <p>Für diese Auswahl sind keine Ablesungen vorhanden.</p>}
          {filtered.slice(0, limit).map(({ reading, period, older }, index) => {
            const delta =
              older &&
              type !== "betriebsmittel" &&
              older.unit === reading.unit &&
              !conflict(reading) &&
              !conflict(older) &&
              readingInstant(reading.recorded_at) > readingInstant(older.recorded_at)
                ? decimalSum([Number(reading.value), -Number(older.value)])
                : null;
            return (
              <div key={reading.id}>
                {filtered[index - 1]?.period !== period && (
                  <h3 className="reading-month-banner site-history-month-title my-3">
                    <Calendar aria-hidden="true" />
                    {monthLabel(period.slice(5))} {period.slice(0, 4)}
                  </h3>
                )}
                <HistoryEntry
                  edits={edits}
                  series={history.data}
                  reading={reading}
                  branch={site.id}
                  earliest={earliest}
                  editable={period === current}
                  delta={delta}
                  conflict={conflict(reading)}
                  onChanged={onChanged}
                />
              </div>
            );
          })}
          {filtered.length > limit && (
            <Button onClick={() => setLimit(limit + 30)}>Weitere Ablesungen anzeigen</Button>
          )}
        </>
      )}
    </section>
  );
}

function HistoryEntry({
  series,
  edits,
  reading,
  branch,
  earliest,
  editable,
  missing = false,
  delta,
  conflict,
  onChanged,
}: {
  edits: HistoryEdits;
  series: SiteReading[];
  reading: SiteReading;
  branch: string;
  earliest: string;
  editable: boolean;
  missing?: boolean;
  delta: number | null;
  conflict: boolean;
  onChanged: () => void;
}) {
  const readOnly = !!useAdminCompanyView();
  const stored = useSyncExternalStore(edits.subscribe, () => edits.get(reading.id));
  // After rollover a pending write may still be verified, but a stale draft
  // must no longer expose a save or delete action.
  const draft = editable || missing || stored?.pending || stored?.busy ? stored : undefined;
  const [photo, setPhoto] = useState("");
  const [photoBusy, setPhotoBusy] = useState(false);
  const [photoError, setPhotoError] = useState("");
  const action = draft?.action ?? (photo || photoBusy || photoError ? "photo" : null);
  const original = draft?.original ?? reading;
  const { value = "", when = "", occurrence = "", note = "", pending = null } = draft ?? {};
  const busy = photoBusy || !!draft?.busy;
  const error = draft?.error ?? photoError;
  const stale =
    missing ||
    readingVersion(original) !== readingVersion(reading) ||
    original.note !== reading.note;
  const locked = busy || !!pending || stale;
  const time = readingTime(when, occurrence);
  function change(patch: Partial<HistoryEdit>) {
    if (draft && edits.get(reading.id) === draft) {
      const changed = "value" in patch || "when" in patch || "occurrence" in patch;
      edits.set(reading.id, { ...draft, ...(changed && { resetAcknowledgement: "" }), ...patch });
    }
  }
  const amountError =
    action === "edit"
      ? validateReadingAmount({ value, readingType: original.reading_type, unit: original.unit })
      : null;
  const valueHint = amountError ?? readingValueHint(value, original.unit);
  // Use the entire site history (including hidden and filtered months).
  // Do not compare a moved entry with its original timestamp or with another item.
  let resetKey = "";
  let neighbors: { previous: SiteReading | null; next: SiteReading | null } | undefined;
  if (
    action === "edit" &&
    !stale &&
    !pending &&
    !time.error &&
    !amountError &&
    original.reading_type !== "betriebsmittel"
  ) {
    const initial = captureMinute(new Date(original.recorded_at));
    const at = readingInstant(
      when === initial.recordedAt && occurrence === initial.occurrence
        ? original.recorded_at
        : time.iso,
    );
    const amount = parseReadingValue(value);
    if (at !== readingInstant(original.recorded_at) || amount !== Number(original.value)) {
      let previous: SiteReading | null = null;
      let next: SiteReading | null = null;
      for (const row of series) {
        if (row.id === original.id || row.reading_type !== original.reading_type) continue;
        const timestamp = readingInstant(row.recorded_at);
        if (timestamp > at) next = row;
        if (timestamp < at) {
          previous = row;
          break;
        }
      }
      neighbors = { previous, next };
      if (fallingMeter(original.reading_type, amount, neighbors)) {
        resetKey = JSON.stringify([at, amount, readingVersion(previous), readingVersion(next)]);
      }
    }
  }
  const needsConfirmation = Boolean(resetKey && resetKey !== draft?.resetAcknowledgement);
  function start(next: "edit" | "delete") {
    if (readOnly || !editable || edits.get(reading.id)) return;
    const capture = captureMinute(new Date(reading.recorded_at));
    edits.set(reading.id, {
      original: reading,
      branch,
      action: next,
      note: reading.note ?? "",
      // Keep decimals unambiguous when saving an existing value such as 1.623.
      value: Number(reading.value).toLocaleString("de-DE", {
        useGrouping: false,
        maximumSignificantDigits: 21,
      }),
      when: capture.recordedAt,
      occurrence: capture.occurrence,
      pending: null,
      error: "",
      busy: false,
    });
  }
  async function save() {
    if (readOnly || !draft || busy || needsConfirmation || edits.get(reading.id) !== draft) return;
    if (!pending && (!editable || stale)) return;
    clearSaveNotice();
    const initial = captureMinute(new Date(original.recorded_at));
    const timestamp =
      when === initial.recordedAt && occurrence === initial.occurrence
        ? original.recorded_at
        : time.iso;
    if (!pending && action === "edit") {
      if (time.error) return;
      const invalid = validateReading({
        value,
        recordedAt: timestamp,
        note,
        readingType: original.reading_type,
        unit: original.unit,
        materialId: original.material_id,
      });
      if (invalid) {
        change({ error: invalid });
        return;
      }
    }
    const writing = { ...draft, busy: true, error: "" };
    edits.set(reading.id, writing);
    try {
      if (pending) await pending.verify();
      else
        await manageReading(
          branch,
          original,
          action === "delete"
            ? null
            : {
                value: parseReadingValue(value),
                recordedAt: timestamp,
                note: note.trim() || null,
                ...(neighbors && {
                  neighbors: {
                    ...neighbors,
                    confirmReset: Boolean(resetKey && resetKey === draft.resetAcknowledgement),
                  },
                }),
              },
        );
    } catch (cause) {
      if (edits.get(reading.id) === writing) {
        edits.set(reading.id, {
          ...draft,
          busy: false,
          pending: cause instanceof UnconfirmedChange ? cause : null,
          error: cause instanceof Error ? cause.message : "Änderung nicht gespeichert.",
        });
      }
      return;
    }
    if (edits.get(reading.id) === writing) {
      edits.set(reading.id, null);
      if (action === "edit") showSaved();
    }
    onChanged();
  }
  async function showPhoto() {
    if (!reading.photo_path) return;
    setPhotoBusy(true);
    setPhotoError("");
    setPhoto("");
    try {
      setPhoto(await readingPhoto(reading.photo_path));
    } catch {
      setPhotoError("Das Foto konnte nicht geladen werden.");
    } finally {
      setPhotoBusy(false);
    }
  }
  return (
    <article className="rounded-xl border bg-card p-4 mb-2">
      <div className="flex flex-wrap justify-between gap-2">
        <strong>{formatDateDe(reading.recorded_at)}</strong>
        <strong>
          {reading.material_name && reading.material_name + " · "}
          {formatReadingValue(reading.value)} {countedUnit(Number(reading.value), reading.unit)}
        </strong>
      </div>
      {stale && !busy && (
        <p role="alert">
          {missing
            ? "Diese Ablesung ist im aktuellen Verlauf nicht mehr vorhanden."
            : "Diese Ablesung wurde inzwischen geändert."}{" "}
          {action === "edit" && "Sie können Ihren Entwurf unten kopieren."}
        </p>
      )}
      {conflict && (
        <p>
          {reading.material_id
            ? "Widersprüchliche Zählungen zur selben Uhrzeit. Angaben prüfen."
            : "Widersprüchliche Zählerstände zur selben Uhrzeit. Angaben prüfen."}
        </p>
      )}
      {delta !== null && delta >= 0 && (
        <p>{deltaAmount(delta, reading.unit)} seit der vorherigen Ablesung</p>
      )}
      {reading.note && <p>{reading.note}</p>}
      {!action && (
        <div className="header-actions flex-wrap mt-3">
          <Button variant="outline" disabled={!reading.photo_path || busy} onClick={showPhoto}>
            {reading.photo_path ? "Foto ansehen" : "Kein Foto vorhanden"}
          </Button>
          {editable && (
            <>
              <Button variant="outline" disabled={readOnly} onClick={() => start("edit")}>
                Bearbeiten
              </Button>
              <Button variant="outline" disabled={readOnly} onClick={() => start("delete")}>
                Ablesung löschen
              </Button>
            </>
          )}
        </div>
      )}
      {action === "edit" && (
        <div className="setup-field mt-3">
          <label>
            Wert ({reading.unit})
            <input
              readOnly={stale}
              disabled={busy || !!pending}
              inputMode="decimal"
              value={value}
              onChange={(e) => {
                change({ value: e.target.value, error: "" });
              }}
              aria-invalid={Boolean(amountError)}
              aria-describedby={valueHint ? `reading-hint-${reading.id}` : undefined}
            />
          </label>
          {valueHint && (
            <small
              id={`reading-hint-${reading.id}`}
              className={amountError ? "field-error" : undefined}
              role={amountError ? "alert" : "status"}
            >
              {valueHint}
            </small>
          )}
          <label>
            Abgelesen am
            <input
              disabled={locked}
              type="datetime-local"
              min={earliest}
              value={when}
              aria-invalid={Boolean(time.error)}
              onChange={(e) => {
                change({ when: e.target.value, occurrence: "", error: "" });
              }}
            />
          </label>
          {time.repeated && (
            <ReadingOccurrence
              value={occurrence}
              disabled={locked}
              onChange={(next) => change({ occurrence: next })}
            />
          )}
          {time.error && (
            <small className="field-error" role="alert">
              {time.error}
            </small>
          )}
          <label className="report-field">
            Notiz
            <textarea
              readOnly={stale}
              disabled={busy || !!pending}
              maxLength={2000}
              value={note}
              onChange={(e) => change({ note: e.target.value })}
            />
          </label>
        </div>
      )}
      {resetKey && (
        <div role="alert">
          <p>Durch diese Änderung fällt der Zählerstand. Bitte Wert und Ablesezeit prüfen.</p>
          <label>
            <input
              type="checkbox"
              disabled={locked}
              checked={!needsConfirmation}
              onChange={(event) =>
                change({ resetAcknowledgement: event.target.checked ? resetKey : "" })
              }
            />{" "}
            Ich bestätige den Rückgang durch Zählerwechsel oder Überlauf.
          </label>
        </div>
      )}
      {action === "photo" && photo && (
        <img
          src={photo}
          alt="Foto der Ablesung"
          className="max-h-96 object-contain my-3"
          onError={() => setPhotoError("Das Foto konnte nicht angezeigt werden.")}
        />
      )}
      {action === "delete" && !stale && !pending && (
        <p className="mt-3">Diese Ablesung wirklich löschen?</p>
      )}
      {stored && !draft && <p role="status">{monthClosed}</p>}
      {error && <p role="alert">{error}</p>}
      {action && (
        <div className="header-actions flex-wrap mt-3">
          {action !== "photo" && (!stale || pending) && (
            <Button
              variant="gold"
              disabled={
                readOnly ||
                busy ||
                needsConfirmation ||
                (!pending && action === "edit" && Boolean(amountError || time.error))
              }
              onClick={save}
            >
              {pending
                ? "Änderung prüfen"
                : action === "delete"
                  ? "Endgültig löschen"
                  : "Speichern"}
            </Button>
          )}
          <Button
            variant="outline"
            disabled={busy}
            onClick={() => {
              if (edits.get(reading.id) === draft) edits.set(reading.id, null);
              setPhoto("");
              setPhotoError("");
            }}
          >
            {action === "photo"
              ? "Schließen"
              : stale && action === "edit"
                ? "Entwurf verwerfen"
                : "Abbrechen"}
          </Button>
        </div>
      )}
    </article>
  );
}
