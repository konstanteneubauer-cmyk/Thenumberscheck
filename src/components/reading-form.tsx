import { clearSaveNotice, showSaved } from "@/lib/save-notice";
import { countedUnit } from "@/lib/material-unit";
import { useLatestReading } from "./use-latest-reading";
import {
  useEffect,
  useRef,
  useState,
  type Dispatch,
  type FormEvent,
  type SetStateAction,
} from "react";
import { Droplets, History, Package, Save, Zap } from "lucide-react";
import { Button } from "@/components/ui/button";
import { formatDateDe } from "@/lib/account-auth";
import { useHistoryMonth } from "@/hooks/use-history-month";
import { historyMonthsKept, inHistoryWindow } from "@/lib/history-window";
import {
  earliestReadingTime,
  localDateTimeValue,
  readingValueHint,
  saveReaderReading,
  validateReading,
  type ReaderWorkspace,
  type ReadingInput,
} from "@/lib/reader-workspace";

// Keep only the current page's draft in memory during a failed background refresh.
// The page can then hide all protected content until access has been verified again.
export type ReadingDraft = ReadingInput & {
  busy: boolean;
  error: string;
};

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
  const { busy, error, previousId, ...reading } = entry;
  const { readingType, value, recordedAt, note, materialId } = reading;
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
  const changed = Boolean(value) && previousId !== undefined && previousId !== currentId;
  const unit =
    readingType === "strom" ? "kWh" : readingType === "wasser" ? "m³" : (material?.unit ?? "");
  const valueHint = unit && readingValueHint(value, unit);
  useEffect(() => {
    if (!busy && isMaterial && materialId && (!material || entry.unit !== unit)) {
      setDraft({
        ...initial,
        readingType,
        recordedAt,
        materialId: material?.id ?? null,
        unit,
        error: "Artikel oder Einheit geändert. Bitte prüfen Sie den Bestand erneut.",
      });
    }
  }, [
    busy,
    entry.unit,
    initial,
    isMaterial,
    material,
    materialId,
    readingType,
    recordedAt,
    setDraft,
    unit,
  ]);
  const validation = validateReading(reading);

  const submitReading = async (event: FormEvent) => {
    event.preventDefault();
    if (
      busy ||
      inFlight.current ||
      !snapshot ||
      snapshot.failed ||
      changed ||
      reading.unit !== unit
    )
      return;
    clearSaveNotice();
    if (validation) {
      setDraft({ ...entry, error: validation });
      return;
    }
    const pending = { ...entry, busy: true, error: "" };
    inFlight.current = true;
    setDraft(pending);
    try {
      await saveReaderReading({ ...reading, previousId: currentId });
      const blank = { ...initial, readingType, unit, materialId, recordedAt: localDateTimeValue() };
      // A late response may only change the exact draft it submitted.
      setDraft((current) => (current === pending ? blank : current));
      if (mounted.current) {
        showSaved();
        onSaved();
      }
    } catch (error) {
      const message =
        error instanceof Error ? error.message : "Die Ablesung konnte nicht gespeichert werden.";
      setDraft((current) => (current === pending ? { ...entry, error: message } : current));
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
      {error && (
        <p className="field-error" role="alert">
          {error}
        </p>
      )}
      <form onSubmit={submitReading} noValidate>
        <div className={segmentedCategories ? "sp-tabs w-fit mb-5" : "reader-reading-types"} role="group" aria-label="Art der Ablesung">
          {([
            ["strom", "Strom", Zap],
            ["wasser", "Wasser", Droplets],
            ["betriebsmittel", "Betriebsmittel", Package],
          ] as const).map(([type, label, Icon]) => (
            <button
              key={type}
              type="button"
              aria-pressed={readingType === type}
              className={segmentedCategories ? "cursor-pointer disabled:cursor-not-allowed disabled:opacity-50" : readingType === type ? "is-active" : ""}
              disabled={busy || (type === "betriebsmittel" && !materials.length)}
              onClick={() => {
                if (busy || readingType === type) return;
                clearSaveNotice();
                setDraft({
                  ...initial,
                  readingType: type,
                  recordedAt,
                  unit: type === "strom" ? "kWh" : type === "wasser" ? "m³" : "",
                });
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
                disabled={busy}
                value={materialId ?? ""}
                onChange={(event) => {
                  if (busy) return;
                  clearSaveNotice();
                  const item = materials.find((m) => m.id === event.target.value);
                  setDraft({
                    ...initial,
                    readingType,
                    recordedAt,
                    materialId: item?.id ?? null,
                    unit: item?.unit ?? "",
                  });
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
              disabled={busy}
              onChange={(event) => {
                if (busy) return;
                setDraft({
                  ...entry,
                  value: event.target.value,
                  previousId: value && previousId !== undefined ? previousId : currentId,
                  error: "",
                });
              }}
              placeholder={isMaterial ? "Menge eingeben" : "Aktueller Stand"}
              aria-describedby={isMaterial || valueHint ? "reading-unit-hint" : undefined}
            />
            {(isMaterial || valueHint) && (
              <small id="reading-unit-hint" role="status">
                {valueHint ||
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
              type="datetime-local"
              value={recordedAt}
              min={earliest}
              max={localDateTimeValue()}
              disabled={busy}
              onChange={(event) => !busy && setDraft({ ...entry, recordedAt: event.target.value })}
            />
            {recordedAt && recordedAt < earliest && (
              <small role="alert">
                Bitte ein Datum innerhalb der letzten {historyMonthsKept} Kalendermonate wählen.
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
            disabled={busy}
            onChange={(event) => !busy && setDraft({ ...entry, note: event.target.value })}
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
                {Number(visibleLatest.value).toLocaleString("de-DE")}{" "}
                {countedUnit(Number(visibleLatest.value), visibleLatest.unit)}
              </strong>{" "}
              · abgelesen am {formatDateDe(visibleLatest.recorded_at)}
            </p>
          )
        )}
        {changed && !busy && snapshot && !snapshot.failed && (
          <div role="alert">
            Neue Ablesung vorhanden. Bitte Ihre Eingabe prüfen.
            <Button
              type="button"
              variant="outline"
              onClick={() => setDraft({ ...entry, previousId: currentId, error: "" })}
            >
              Stand geprüft
            </Button>
          </div>
        )}
        <Button type="submit" variant="gold" disabled={busy || !snapshot || snapshot.failed || changed || Boolean(validation)}>
          <Save size={17} />
          {busy ? "Wird gespeichert …" : "Ablesung speichern"}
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
                {Number(reading.value).toLocaleString("de-DE")} {countedUnit(Number(reading.value), reading.unit)}
              </b>
              {reading.note && <p>{reading.note}</p>}
            </article>
          ))}
        </div>
      )}
    </section>
  );
}
