import type { ReadingType } from "@/lib/reader-workspace";
import { recordsAtSite, type SiteUsage } from "@/lib/cleaning-sites";
import { useAdminCompanyView } from "@/components/admin-company-view";
import { notifyReadingDevices } from "@/lib/reading-changes";
import { clearSaveNotice, showSaved } from "@/lib/save-notice";
import { countedUnit } from "@/lib/material-unit";
import { formatReadingValue, parseReadingValue, validateReadingAmount } from "@/lib/reading-value";
import { occupiedTime, UnconfirmedReading, verifyReading } from "@/lib/reading-write";
import { ReadingOccurrence } from "./reading-occurrence";
import { captureMinute, readingTime, sameReadingTime } from "@/lib/reading-time";
import { useLatestReading } from "./use-latest-reading";
import { MeterStep, MeterSummary, PhotoSuggestion, SavedMeterPhoto } from "./reader-meter-steps";
import { ReaderMeterPhoto } from "./reader-meter-photo";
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
  observedReadings,
  readingChanged,
  fallingMeter,
  type ReadingBaseline,
  saveReaderReading,
  validateReading,
  type ReaderWorkspace,
  type ReadingInput,
} from "@/lib/reader-workspace";

// Keep only the current page's draft in memory during a failed background refresh.
// The page can then hide all protected content until access has been verified again.
type Entry = ReadingInput & {
  photo?: File | null;
  valueFromPhoto?: boolean;
  busy: boolean;
  error: string;
  materialName?: string;
  manualTime?: boolean;
  observed?: ReadingBaseline | undefined;
  confirmReset?: boolean;
  unconfirmed?: UnconfirmedReading["submitted"] | undefined;
};

export type ReadingDraft = Entry & { parked?: Map<string, Entry> | undefined };

function draftKey(entry: Entry) {
  // The same article may have a new unit by the time the draft is restored.
  return JSON.stringify([entry.readingType, entry.materialId]);
}

// Only the active reading is submitted. Unsaved siblings stay in the page state,
// so access revocation or leaving the page removes them in one operation.
function switchDraft(current: ReadingDraft, next: Entry): ReadingDraft {
  const { parked: others, ...active } = current;
  const parked = new Map(others);
  if (active.value || active.note || active.photo) parked.set(draftKey(active), active);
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
  readerSteps?: boolean;
  companyId: string;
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

export function ReadingForm(props: ReadingFormProps & SiteUsage) {
  const meterTypes = (["strom", "wasser", "betriebsmittel"] as const).filter((type) =>
    recordsAtSite(props, type),
  );
  if (
    !meterTypes.length ||
    (props.cleaningSite &&
      meterTypes.length === 1 &&
      meterTypes[0] === "betriebsmittel" &&
      !props.materials.length)
  ) {
    return (
      <p className="setup-hint">
        {props.cleaningSite?.kind === "customer"
          ? "Dieser Einsatzort hat keine Zähler. Die zugehörigen Arbeiten erfassen Sie unter Einsätze."
          : "Für dieses Lager sind keine Ablesungen eingerichtet."}
      </p>
    );
  }
  return (
    <CaptureForm
      key={props.branchId + ":" + meterTypes.join(",")}
      {...props}
      meterTypes={meterTypes}
    />
  );
}

function CaptureForm({
  meterTypes,
  companyId,
  branchId,
  materials,
  draft,
  setDraft,
  onSaved,
  title = "Neue Ablesung",
  segmentedCategories = false,
  readerSteps = false,
}: ReadingFormProps & { meterTypes: ReadingType[] }) {
  const readOnly = !!useAdminCompanyView();
  const [initial] = useState<ReadingDraft>(() => ({
    branchId,
    readingType: meterTypes[0]!,
    materialId: null,
    unit: meterTypes[0] === "strom" ? "kWh" : meterTypes[0] === "wasser" ? "m³" : "",
    value: "",
    recordedAt: localDateTimeValue(),
    note: "",
    error: "",
    busy: false,
  }));
  const entry =
    draft?.branchId === branchId && meterTypes.includes(draft.readingType) ? draft : initial;
  const {
    photo = null,
    valueFromPhoto = false,
    busy,
    error,
    observed,
    confirmReset = false,
    manualTime = false,
    materialName,
    unconfirmed,
    parked,
    ...reading
  } = entry;
  const locked = busy || !!unconfirmed;
  const { readingType, value, note, materialId } = reading;
  const minute = useSyncExternalStore(subscribeToMinute, currentMinute);
  const clock = captureMinute(new Date(minute));
  const now = clock.recordedAt;
  const followClock = !manualTime && !value && !note && !photo && !busy;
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
  // A disabled item must stay selectable for reviewing a parked draft, even
  // if there are no active items left. It remains ineligible for submission.
  const unavailable = new Map<string, string>();
  if (materialId && !material) unavailable.set(materialId, materialName || "Artikel");
  if (parked?.size) {
    const active = new Set(materials.map((item) => item.id));
    for (const draft of parked.values()) {
      if (draft.materialId && !active.has(draft.materialId)) {
        unavailable.set(draft.materialId, draft.materialName || "Artikel");
      }
    }
  }
  const isMaterial = readingType === "betriebsmittel";
  const meterSteps = readerSteps && !isMaterial;
  const current = useHistoryMonth();
  const earliest = earliestReadingTime(current);
  const [revision, setRevision] = useState(0);
  const snapshot = useLatestReading(
    branchId,
    readingType,
    materialId,
    time.error ? "" : time.iso,
    revision,
  );
  const rows = snapshot?.row;
  const previous = rows?.previous;
  const next = rows?.next;
  // Keep the hidden opening reading in both the conflict and reset checks.
  const baseline = observedReadings(rows);
  useEffect(() => {
    // When the user types while the date lookup is loading, bind the first
    // valid result instead of treating a missing response as an empty series.
    if (!locked && value && !observed && rows && !time.error) {
      setDraft((current) =>
        current === entry ? { ...entry, observed: observedReadings(rows) } : current,
      );
    }
  }, [entry, locked, observed, rows, setDraft, time.error, value]);
  const changed = Boolean(value && observed && readingChanged(observed, baseline));
  const unit =
    readingType === "strom" ? "kWh" : readingType === "wasser" ? "m³" : (material?.unit ?? "");
  const changedUnit = isMaterial && !!material && entry.unit !== unit && !!value;
  const missingMaterial = isMaterial && !!materialId && !material;
  const needsItem = isMaterial && !material;
  const shownUnit = changedUnit || missingMaterial ? reading.unit : unit;
  const valueHint = shownUnit && readingValueHint(value, shownUnit);
  const valueError = value ? validateReadingAmount(reading) : null;
  useEffect(() => {
    // An empty amount is safe to relabel. Never silently reinterpret or clear
    // an amount entered in a different unit (including a parked draft).
    if (!locked && material && entry.unit !== unit && !value) {
      setDraft((current) => (current === entry ? { ...entry, unit } : current));
    }
  }, [locked, entry, material, unit, value, setDraft]);
  const validation = validateReading({ ...reading, recordedAt, occurrence });
  const sameTime = Boolean(
    value && previous && !time.error && sameReadingTime(time.iso, previous.recorded_at),
  );
  const amount = parseReadingValue(value);
  const reset = !validation && !sameTime && fallingMeter(readingType, amount, rows);
  const canSubmit =
    !readOnly &&
    !busy &&
    (!!unconfirmed ||
      (snapshot &&
        !snapshot.failed &&
        observed &&
        !changed &&
        !sameTime &&
        (!reset || confirmReset) &&
        !needsItem &&
        !validation &&
        reading.unit === unit));

  const changeAmount = (nextValue: string, fromPhoto = false) => {
    if (locked || needsItem || changedUnit) return;
    setDraft({
      ...entry,
      value: nextValue,
      valueFromPhoto: fromPhoto,
      ...captureTime(),
      observed: value && observed ? observed : rows && !time.error ? baseline : undefined,
      confirmReset: false,
      error: "",
    });
  };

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
          ...(meterSteps && photo ? { photo } : {}),
          recordedAt,
          occurrence,
          ...baseline,
          confirmReset: reset && confirmReset,
        });
      // A late confirmation still affects other devices after this form unmounts.
      notifyReadingDevices(companyId);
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
        if (meterSteps) setRevision((n) => n + 1);
        showSaved();
        onSaved();
      }
    } catch (error) {
      const message =
        error instanceof Error ? error.message : "Die Ablesung konnte nicht gespeichert werden.";
      // Discard the pre-submit snapshot immediately. Do not allow another submit
      // while waiting for the competing reading to appear on the next poll.
      if (mounted.current && message === occupiedTime) setRevision((n) => n + 1);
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
    <section
      className={
        meterSteps ? "report-panel reader-capture reader-meter" : "report-panel reader-capture"
      }
    >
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
          )
            .filter(([type]) => meterTypes.includes(type))
            .map(([type, label, Icon]) => (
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
                disabled={
                  locked || (type === "betriebsmittel" && !materials.length && !unavailable.size)
                }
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
        {meterSteps && (
          <>
            {snapshot?.failed ? (
              <p role="alert">Die Vergleichswerte konnten nicht geladen werden.</p>
            ) : (
              <MeterSummary
                previous={
                  previous && inHistoryWindow(previous.recorded_at, current) ? previous : null
                }
                amount={value && !valueError ? amount : null}
                unit={unit}
                loading={!snapshot}
                invalidTime={!!time.error}
                reset={reset || sameTime || changed}
              />
            )}
            <section className="reader-photo-step">
              <MeterStep step={1} />
              <ReaderMeterPhoto
                key={readingType}
                disabled={locked}
                value={photo}
                onChange={(file) => {
                  if (locked) return;
                  clearSaveNotice();
                  // A new picture must not inherit a suggestion made for the old
                  // one. Leave values the reader typed or corrected untouched.
                  setDraft({
                    ...entry,
                    photo: file,
                    ...captureTime(),
                    error: "",
                    ...(file && valueFromPhoto
                      ? {
                          value: "",
                          valueFromPhoto: false,
                          observed: undefined,
                          confirmReset: false,
                        }
                      : {}),
                  });
                }}
              />
            </section>
            <MeterStep step={2} />
            {photo && !locked && !value && (
              <PhotoSuggestion
                file={photo}
                type={readingType}
                onAccept={(n) => changeAmount(n, true)}
              />
            )}
          </>
        )}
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
                      materialId: event.target.value || null,
                      materialName: item?.name ?? "",
                      unit: item?.unit ?? "",
                    }),
                  );
                }}
              >
                <option value="">Bitte auswählen</option>
                {[...unavailable].map(([id, name]) => (
                  <option key={id} value={id}>
                    {name} · nicht mehr verfügbar
                  </option>
                ))}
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
              {isMaterial
                ? shownUnit
                  ? `Menge in ${shownUnit}`
                  : "Menge"
                : `${meterSteps ? "Aktueller " : ""}Zählerstand (${unit})`}{" "}
              <span className="required">*</span>
            </label>
            <input
              id="reading-value"
              inputMode="decimal"
              value={value}
              disabled={locked || needsItem || changedUnit}
              onChange={(event) => changeAmount(event.target.value)}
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
                  (needsItem
                    ? "Bitte zuerst ein Betriebsmittel auswählen."
                    : "Bitte erfassen Sie den aktuell gezählten Lagerbestand in der angegebenen Einheit.")}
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
                  confirmReset: false,
                  observed: undefined,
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
                    confirmReset: false,
                    observed: undefined,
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
        {missingMaterial && (
          <p role="alert">
            Dieser Artikel ist nicht mehr verfügbar. Der Entwurf kann nicht gespeichert werden.
          </p>
        )}
        {changedUnit && !locked && (
          <div role="alert">
            <p>
              Die Einheit wurde geändert. Ihr Entwurf enthält {value} {reading.unit}. Bitte die
              Menge in {unit} prüfen. Eine automatische Umrechnung ist nicht möglich.
            </p>
            <Button
              type="button"
              variant="outline"
              onClick={() =>
                setDraft({ ...entry, unit, value: "", observed: undefined, error: "" })
              }
            >
              Menge neu eingeben
            </Button>
            <Button
              type="button"
              variant="outline"
              disabled={Boolean(validateReadingAmount({ ...reading, unit }))}
              onClick={() => setDraft({ ...entry, unit, error: "" })}
            >
              {value} {unit} bestätigen
            </Button>
          </div>
        )}
        <label className="report-field report-notes">
          <span className="report-field-label">Notiz (optional)</span>
          <textarea
            rows={meterSteps ? 2 : 3}
            maxLength={2000}
            value={note}
            disabled={locked || needsItem}
            onChange={(event) =>
              !locked &&
              !needsItem &&
              setDraft({ ...entry, note: event.target.value, ...captureTime(), error: "" })
            }
            placeholder="Besonderheiten zur Ablesung"
          />
        </label>
        {snapshot?.failed
          ? !meterSteps && <p role="alert">Die Vergleichswerte konnten nicht geladen werden.</p>
          : !time.error &&
            [previous, next].map((row, index) =>
              row && (!meterSteps || index !== 0) && inHistoryWindow(row.recorded_at, current) ? (
                <p key={row.id}>
                  {index === 0 ? "Vorherige Ablesung" : "Nächste Ablesung"}{" "}
                  <strong>
                    {formatReadingValue(row.value)} {countedUnit(Number(row.value), row.unit)}
                  </strong>{" "}
                  · {formatDateDe(row.recorded_at)}
                </p>
              ) : null,
            )}
        {changed && !locked && !sameTime && !time.error && rows && (
          <div role="alert">
            Eine angrenzende Ablesung hat sich geändert. Bitte Ihre Eingabe prüfen.
            <Button
              type="button"
              variant="outline"
              onClick={() =>
                setDraft({
                  ...entry,
                  observed: baseline,
                  confirmReset: false,
                  error: "",
                })
              }
            >
              Stand geprüft
            </Button>
          </div>
        )}
        {reset && !changed && !locked && (
          <div role="alert">
            <p>
              {previous &&
                amount < Number(previous.value) &&
                "Der eingegebene Stand ist niedriger als der vorherige Stand. "}
              {next &&
                amount > Number(next.value) &&
                "Der eingegebene Stand ist höher als der nächste Stand. "}
              Bitte Wert und Ablesezeit prüfen.
            </p>
            <label>
              <input
                type="checkbox"
                checked={confirmReset}
                onChange={(event) =>
                  setDraft({ ...entry, confirmReset: event.target.checked, error: "" })
                }
              />{" "}
              Ich bestätige den Rückgang durch Zählerwechsel oder Überlauf.
            </label>
          </div>
        )}
        {meterSteps && <MeterStep step={3} />}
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
              {reading.photo_path && (
                <SavedMeterPhoto key={reading.photo_path} path={reading.photo_path} />
              )}
            </article>
          ))}
        </div>
      )}
    </section>
  );
}
