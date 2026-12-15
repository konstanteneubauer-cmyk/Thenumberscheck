import { clearSaveNotice, showSaved } from "@/lib/save-notice";
import { countedUnit } from "@/lib/material-unit";
import { useLatestReading } from "./use-latest-reading";
import { useEffect, useRef, useState, type FormEvent } from "react";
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
  type ReadingType,
} from "@/lib/reader-workspace";

type ReadingFormProps = {
  title?: string;
  segmentedCategories?: boolean;
  branchId: string;
  materials: ReaderWorkspace["materials"];
  onStart?: () => void;
  onSaved: () => void;
};

export function ReadingForm({ branchId, materials, onStart, onSaved, title = "Neue Ablesung", segmentedCategories = false }: ReadingFormProps) {
  const [readingType, setReadingType] = useState<ReadingType>("strom");
  const [materialId, setMaterialId] = useState("");
  const [value, setValue] = useState("");
  const [recordedAt, setRecordedAt] = useState(localDateTimeValue());
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const inFlight = useRef(false);
  const material = materials.find((item) => item.id === materialId);

  const isMaterial = readingType === "betriebsmittel";
  const current = useHistoryMonth();
  const earliest = earliestReadingTime(current);
  const snapshot = useLatestReading([branchId], readingType, isMaterial ? materialId : null);
  const [baseline, setBaseline] = useState<string | null | undefined>();
  // An opening reading still participates in duplicate submission protection.
  const currentId = snapshot?.row?.id ?? null;
  const visibleLatest =
    snapshot?.row && inHistoryWindow(snapshot.row.recorded_at, current) ? snapshot.row : null;
  const changed = Boolean(value) && baseline !== undefined && baseline !== currentId;
  const resetDraft = () => { setValue(""); setBaseline(undefined); setError(""); };
  const unit =
    readingType === "strom" ? "kWh" : readingType === "wasser" ? "m³" : (material?.unit ?? "");
  const valueHint = unit && readingValueHint(value, unit);
  const previousUnit = useRef(unit);
  useEffect(() => {
    if (isMaterial && previousUnit.current !== unit && value) {
      setValue("");
      setBaseline(undefined);
      setError("Die Einheit hat sich geändert. Bitte geben Sie den Bestand erneut ein.");
    }
    previousUnit.current = unit;
  }, [unit, isMaterial, value]);
  const reading = {
    branchId,
    readingType,
    materialId: isMaterial ? (material?.id ?? null) : null,
    value,
    unit,
    recordedAt,
    note,
  };
  const validation = validateReading(reading);

  const submitReading = async (event: FormEvent) => {
    event.preventDefault();
    if (inFlight.current || !snapshot || snapshot.failed || changed) return;
    clearSaveNotice();
    if (validation) {
      setError(validation);
      return;
    }
    inFlight.current = true;
    setBusy(true);
    setError("");
    onStart?.();
    try {
      await saveReaderReading({ ...reading, previousId: currentId });
      setValue("");
      setNote("");
      setRecordedAt(localDateTimeValue());
      showSaved();
      onSaved();
    } catch (error) {
      setError(
        error instanceof Error ? error.message : "Die Ablesung konnte nicht gespeichert werden.",
      );
    } finally {
      inFlight.current = false;
      setBusy(false);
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
              disabled={type === "betriebsmittel" && !materials.length}
              onClick={() => {
                if (readingType !== type) resetDraft();
                setReadingType(type);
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
                value={materialId}
                onChange={(event) => { resetDraft(); setMaterialId(event.target.value); }}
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
              onChange={(event) => { if (!value) setBaseline(currentId); setValue(event.target.value); }}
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
              onChange={(event) => setRecordedAt(event.target.value)}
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
            onChange={(event) => setNote(event.target.value)}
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
        {changed && !snapshot?.failed && <div role="alert">Neue Ablesung vorhanden. Bitte Ihre Eingabe prüfen.
          <Button type="button" variant="outline" onClick={() => { setBaseline(currentId); setError(""); }}>Stand geprüft</Button>
        </div>}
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
