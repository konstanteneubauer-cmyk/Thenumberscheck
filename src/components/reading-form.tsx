import { clearSaveNotice, showSaved } from "@/lib/save-notice";
import { countedUnit } from "@/lib/material-unit";
import { formatReadingValue, validateReadingAmount } from "@/lib/reading-value";
import { occupiedTime, UnconfirmedReading, verifyReading } from "@/lib/reading-write";
import { ReadingOccurrence } from "./reading-occurrence";
import { captureMinute, readingTime } from "@/lib/reading-time";
import { useLatestReading } from "./use-latest-reading";
import {
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type Dispatch,
  type FormEvent,
  type SetStateAction,
} from "react";
import { Droplets, History, Package, Save, Zap } from "lucide-react";
import { Button } from "@/components/ui/button";
import { formatDateDe } from "@/lib/account-auth";
import { useHistoryMonth } from "@/hooks/use-history-month";
import { inHistoryWindow } from "@/lib/history-window";
import {
  earliestReadingTime,
  localDateTimeValue,
  readingValueHint,
  readingVersion,
  saveReaderReading,
  validateReading,
  type ReaderWorkspace,
  type ReadingInput,
} from "@/lib/reader-workspace";

// Keep only the current page's draft in memory during a failed background refresh.
// The page can then hide all protected content until access has been verified again.
type Entry = ReadingInput & {
  busy: boolean;
  error: string;
  manualTime?: boolean;
  unconfirmed?: UnconfirmedReading["submitted"] | undefined;
};

export type ReadingDraft = Entry & { parked?: Map<string, Entry> | undefined };

function draftKey(entry: Entry) {
  return JSON.stringify([entry.readingType, entry.materialId, entry.unit]);
}

// Only the active reading is submitted. Unsaved siblings stay in the page state,
// so access revocation or leaving the page removes them in one operation.
function switchDraft(current: ReadingDraft, next: Entry): ReadingDraft {
  const { parked: others, ...active } = current;
  const parked = new Map(others);
  if (active.value || active.note) parked.set(draftKey(active), active);
  const target = draftKey(next);
  const restored = parked.get(target) ?? next;
  parked.delete(target);
  return { ...restored, parked };
}

export type DraftProps = {
  draft: ReadingDraft | null;
  setDraft: Dispatch<SetStateAction<ReadingDraft | null>>;
};

type ReadingFormProps = DraftProps & {
  title?: string;
  segmentedCategories?: boolean;
  branchId: string;
  materials: ReaderWorkspace["materials"];
  onSaved: () => void;
};

const currentMinute = () => Math.floor(Date.now() / 60000) * 60000;

function subscribeToMinute(refresh: () => void) {
  let timer: number;
  function schedule() {
    timer = window.setTimeout(update, 60_000 - (Date.now() % 60_000));
  }
  function update() {
    window.clearTimeout(timer);
    schedule();
    refresh();
  }
  schedule();
  window.addEventListener("focus", update);
  document.addEventListener("visibilitychange", update);
  return () => {
    window.clearTimeout(timer);
    window.removeEventListener("focus", update);
    document.removeEventListener("visibilitychange", update);
  };
}

export function ReadingForm({
  branchId,
  materials,
  draft,
  setDraft,
  onSaved,
  title = "Neue Ablesung",
  segmentedCategories = false,
}: ReadingFormProps) {
  const [initial] = useState<ReadingDraft>(() => ({
    branchId,
    readingType: "strom",
    materialId: null,
    unit: "kWh",
    value: "",
    recordedAt: localDateTimeValue(),
    note: "",
    error: "",
    busy: false,
  }));
  const entry = draft?.branchId === branchId ? draft : initial;
  const { busy, error, previousId, manualTime = false, unconfirmed, parked, ...reading } = entry;
  const locked = busy || !!unconfirmed;
  const { readingType, value, note, materialId } = reading;
  const minute = useSyncExternalStore(subscribeToMinute, currentMinute);
  const clock = captureMinute(new Date(minute));
  const now = clock.recordedAt;
  const followClock = !manualTime && !value && !note && !busy;
  const recordedAt = followClock ? now : reading.recordedAt;
  // Timers can be throttled in background tabs. Take a fresh time at the
  // first keystroke, then keep it throughout edits and retries.
  const occurrence = (followClock ? clock.occurrence : reading.occurrence) ?? "";
  const time = readingTime(recordedAt, occurrence);
  const captureTime = () => (followClock ? captureMinute() : { recordedAt, occurrence });
  const inFlight = useRef(false);
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const material = materials.find((item) => item.id === materialId);
  const isMaterial = readingType === "betriebsmittel";
  const current = useHistoryMonth();
  const earliest = earliestReadingTime(current);
  const snapshot = useLatestReading([branchId], readingType, materialId);
  // An opening reading still participates in duplicate submission protection.
  const currentId = snapshot?.row?.id ?? null;
  const visibleLatest =
    snapshot?.row && inHistoryWindow(snapshot.row.recorded_at, current) ? snapshot.row : null;
  const currentVersion = readingVersion(snapshot?.row);
  const changed =
    Boolean(value) &&
    previousId !== undefined &&
    (previousId !== currentId || reading.previousVersion !== currentVersion);
  const unit =
    readingType === "strom" ? "kWh" : readingType === "wasser" ? "m³" : (material?.unit ?? "");
  const valueHint = unit && readingValueHint(value, unit);
  const valueError = value ? validateReadingAmount(reading) : null;
  useEffect(() => {
    if (!locked && isMaterial && materialId && (!material || entry.unit !== unit)) {
      setDraft({
        ...initial,
        parked,
        occurrence,
        readingType,
        recordedAt,
        manualTime,
        materialId: material?.id ?? null,
        unit,
        error: "Artikel oder Einheit geändert. Bitte prüfen Sie den Bestand erneut.",
      });
    }
  }, [
    locked,
    entry.unit,
    initial,
    isMaterial,
    material,
    materialId,
    manualTime,
    occurrence,
    parked,
    readingType,
    recordedAt,
    setDraft,
    unit,
  ]);
  const validation = validateReading({ ...reading, recordedAt, occurrence });
  const sameTime = Boolean(
    value &&
    visibleLatest &&
    !time.error &&
    Date.parse(time.iso) === Date.parse(visibleLatest.recorded_at),
  );
  const canSubmit =
    !busy &&
    (!!unconfirmed ||
      (snapshot &&
        !snapshot.failed &&
        !changed &&
        !sameTime &&
        !validation &&
        reading.unit === unit));

  const submitReading = async (event: FormEvent) => {
    event.preventDefault();
    if (!canSubmit || inFlight.current) return;
    clearSaveNotice();
    const pending = { ...entry, busy: true, error: "" };
    inFlight.current = true;
    setDraft(pending);
    try {
      if (unconfirmed) await verifyReading(unconfirmed);
      else
        await saveReaderReading({
          ...reading,
          recordedAt,
          occurrence,
          previousId: currentId,
          previousVersion: currentVersion,
        });
      const blank = {
        ...initial,
        parked,
        readingType,
        unit,
        materialId,
        recordedAt: localDateTimeValue(),
      };
      // A late response may only change the exact draft it submitted.
      setDraft((current) => (current === pending ? blank : current));
      if (mounted.current) {
        showSaved();
        onSaved();
      }
    } catch (error) {
      const message =
        error instanceof Error ? error.message : "Die Ablesung konnte nicht gespeichert werden.";
      setDraft((current) =>
        current === pending
          ? {
              ...entry,
              error: message,
              unconfirmed: error instanceof UnconfirmedReading ? error.submitted : undefined,
            }
          : current,
      );
    } finally {
      inFlight.current = false;
    }
  };

  return (
    <section className="report-panel reader-capture">
      <h2>
        <Save size={21} />
        {title}
      </h2>
      <form onSubmit={submitReading} noValidate>
        <div
          className={segmentedCategories ? "sp-tabs w-fit mb-5" : "reader-reading-types"}
          role="group"
          aria-label="Art der Ablesung"
        >
          {(
            [
              ["strom", "Strom", Zap],
              ["wasser", "Wasser", Droplets],
              ["betriebsmittel", "Betriebsmittel", Package],
            ] as const
          ).map(([type, label, Icon]) => (
            <button
              key={type}
              type="button"
              aria-pressed={readingType === type}
              className={
                segmentedCategories
                  ? "cursor-pointer disabled:cursor-not-allowed disabled:opacity-50"
                  : readingType === type
                    ? "is-active"
                    : ""
              }
              disabled={locked || (type === "betriebsmittel" && !materials.length)}
              onClick={() => {
                if (locked || readingType === type) return;
                clearSaveNotice();
                setDraft(
                  switchDraft(entry, {
                    ...initial,
                    occurrence,
                    readingType: type,
                    recordedAt,
                    manualTime,
                    unit: type === "strom" ? "kWh" : type === "wasser" ? "m³" : "",
                  }),
                );
              }}
            >
              {!segmentedCategories && <Icon size={18} />}
              {label}
            </button>
          ))}
        </div>
        <div className="setup-grid">
          {readingType === "betriebsmittel" && (
            <div className="setup-field">
              <label htmlFor="reading-material">
                Betriebsmittel <span className="required">*</span>
              </label>
              <select
                id="reading-material"
                disabled={locked}
                value={materialId ?? ""}
                onChange={(event) => {
                  if (locked) return;
                  clearSaveNotice();
                  const item = materials.find((m) => m.id === event.target.value);
                  setDraft(
                    switchDraft(entry, {
                      ...initial,
                      occurrence,
                      readingType,
                      recordedAt,
                      manualTime,
                      materialId: item?.id ?? null,
                      unit: item?.unit ?? "",
                    }),
                  );
                }}
              >
                <option value="">Bitte auswählen</option>
                {materials.map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.name} ({item.unit})
                  </option>
                ))}
              </select>
            </div>
          )}
          <div className="setup-field">
            <label htmlFor="reading-value">
              {isMaterial ? (unit ? `Menge in ${unit}` : "Menge") : `Zählerstand (${unit})`}{" "}
              <span className="required">*</span>
            </label>
            <input
              id="reading-value"
              inputMode="decimal"
              value={value}
              disabled={locked}
              onChange={(event) => {
                if (locked) return;
                setDraft({
                  ...entry,
                  value: event.target.value,
                  ...captureTime(),
                  previousId: value && previousId !== undefined ? previousId : currentId,
                  previousVersion:
                    value && reading.previousVersion !== undefined
                      ? reading.previousVersion
                      : currentVersion,
                  error: "",
                });
              }}
              placeholder={isMaterial ? "Menge eingeben" : "Aktueller Stand"}
              aria-invalid={Boolean(valueError)}
              aria-describedby={
                valueError || isMaterial || valueHint ? "reading-unit-hint" : undefined
              }
            />
            {(valueError || isMaterial || valueHint) && (
              <small
                id="reading-unit-hint"
                role="status"
                className={valueError ? "field-error" : undefined}
              >
                {valueError ||
                  valueHint ||
                  "Bitte erfassen Sie den aktuell gezählten Lagerbestand in der angegebenen Einheit."}
              </small>
            )}
          </div>
          <div className="setup-field">
            <label htmlFor="reading-date">
              Abgelesen am <span className="required">*</span>
            </label>
            <input
              id="reading-date"
              aria-invalid={Boolean(time.error)}
              aria-describedby={time.error ? "reading-time-error" : undefined}
              type="datetime-local"
              value={recordedAt}
              min={earliest}
              max={now}
              disabled={locked}
              onChange={(event) =>
                !locked &&
                setDraft({
                  ...entry,
                  recordedAt: event.target.value,
                  occurrence: "",
                  manualTime: true,
                  error: "",
                })
              }
            />
            {time.repeated && (
              <ReadingOccurrence
                value={occurrence}
                disabled={locked}
                onChange={(selected) =>
                  setDraft({
                    ...entry,
                    recordedAt,
                    occurrence: selected,
                    manualTime: true,
                    error: "",
                  })
                }
              />
            )}
            {time.error && (
              <small className="field-error" id="reading-time-error" role="alert">
                {time.error}
              </small>
            )}
          </div>
        </div>
        <label className="report-field report-notes">
          <span className="report-field-label">Notiz (optional)</span>
          <textarea
            rows={3}
            maxLength={2000}
            value={note}
            disabled={locked}
            onChange={(event) =>
              !locked &&
              setDraft({ ...entry, note: event.target.value, ...captureTime(), error: "" })
            }
            placeholder="Besonderheiten zur Ablesung"
          />
        </label>
        {snapshot?.failed ? (
          <p role="alert">Der Standortstand ist gerade nicht erreichbar.</p>
        ) : (
          visibleLatest && (
            <p>
              Zuletzt eingegangen:{" "}
              <strong>
                {formatReadingValue(visibleLatest.value)}{" "}
                {countedUnit(Number(visibleLatest.value), visibleLatest.unit)}
              </strong>{" "}
              · abgelesen am {formatDateDe(visibleLatest.recorded_at)}
            </p>
          )
        )}
        {changed && !locked && !sameTime && snapshot && !snapshot.failed && (
          <div role="alert">
            {previousId === currentId
              ? "Der letzte Stand wurde korrigiert."
              : "Neue Ablesung vorhanden."}{" "}
            Bitte Ihre Eingabe prüfen.
            <Button
              type="button"
              variant="outline"
              onClick={() =>
                setDraft({
                  ...entry,
                  previousId: currentId,
                  previousVersion: currentVersion,
                  error: "",
                })
              }
            >
              Stand geprüft
            </Button>
          </div>
        )}
        {(error || (sameTime && !busy)) && (
          <p className="field-error" role="alert">
            {sameTime && !unconfirmed ? occupiedTime : error}
          </p>
        )}
        <Button type="submit" variant="gold" disabled={!canSubmit}>
          <Save size={17} />
          {unconfirmed
            ? busy
              ? "Wird geprüft …"
              : "Speicherung prüfen"
            : busy
              ? "Wird gespeichert …"
              : "Ablesung speichern"}
        </Button>
      </form>
    </section>
  );
}

export function ReadingHistory({
  branchName,
  readings,
}: {
  branchName: string;
  readings: ReaderWorkspace["readings"];
}) {
  const current = useHistoryMonth();
  const visible = readings.filter((row) => inHistoryWindow(row.recorded_at, current));
  return (
    <section className="report-panel">
      <h2>
        <History size={21} />
        Verlauf · {branchName}
      </h2>
      {!visible.length ? (
        <div className="report-empty">
          <History size={32} />
          <p>Für diesen Standort sind noch keine Ablesungen gespeichert.</p>
        </div>
      ) : (
        <div className="reader-history">
          {visible.map((reading) => (
            <article key={reading.id}>
              <div>
                <strong>
                  {reading.reading_type === "strom"
                    ? "Strom"
                    : reading.reading_type === "wasser"
                      ? "Wasser"
                      : (reading.material_name ?? "Betriebsmittel")}
                </strong>
                <span>{formatDateDe(reading.recorded_at)}</span>
              </div>
              <b>
                {formatReadingValue(reading.value)}{" "}
                {countedUnit(Number(reading.value), reading.unit)}
              </b>
              {reading.note && <p>{reading.note}</p>}
            </article>
          ))}
        </div>
      )}
    </section>
  );
}
