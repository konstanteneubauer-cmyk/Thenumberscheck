import { useRef, useState, type FormEvent } from "react";
import { Droplets, History, Package, Save, Zap } from "lucide-react";
import { Button } from "@/components/ui/button";
import { formatDateDe } from "@/lib/account-auth";
import {
  localDateTimeValue,
  saveReaderReading,
  validateReading,
  type ReaderWorkspace,
  type ReadingType,
} from "@/lib/reader-workspace";

type ReadingFormProps = {
  branchId: string;
  materials: ReaderWorkspace["materials"];
  onStart: () => void;
  onSaved: () => void;
};

export function ReadingForm({ branchId, materials, onStart, onSaved }: ReadingFormProps) {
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
  const unit =
    readingType === "strom" ? "kWh" : readingType === "wasser" ? "m³" : (material?.unit ?? "");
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
    if (inFlight.current) return;
    if (validation) {
      setError(validation);
      return;
    }
    inFlight.current = true;
    setBusy(true);
    setError("");
    onStart();
    try {
      await saveReaderReading(reading);
      setValue("");
      setNote("");
      setRecordedAt(localDateTimeValue());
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
        Neue Ablesung
      </h2>
      {error && (
        <p className="field-error" role="alert">
          {error}
        </p>
      )}
      <form onSubmit={submitReading} noValidate>
        <div className="reader-reading-types" role="group" aria-label="Art der Ablesung">
          <button
            type="button"
            className={readingType === "strom" ? "is-active" : ""}
            onClick={() => setReadingType("strom")}
          >
            <Zap size={18} />
            Strom
          </button>
          <button
            type="button"
            className={readingType === "wasser" ? "is-active" : ""}
            onClick={() => setReadingType("wasser")}
          >
            <Droplets size={18} />
            Wasser
          </button>
          <button
            type="button"
            className={readingType === "betriebsmittel" ? "is-active" : ""}
            onClick={() => setReadingType("betriebsmittel")}
            disabled={!materials.length}
          >
            <Package size={18} />
            Betriebsmittel
          </button>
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
                onChange={(event) => setMaterialId(event.target.value)}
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
              onChange={(event) => setValue(event.target.value)}
              placeholder={isMaterial ? "Menge eingeben" : "Aktueller Stand"}
              aria-describedby={readingType === "betriebsmittel" ? "reading-unit-hint" : undefined}
            />
            {readingType === "betriebsmittel" && (
              <small id="reading-unit-hint">
                Bitte erfassen Sie den aktuell gezählten Lagerbestand in der angegebenen Einheit.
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
              max={localDateTimeValue()}
              onChange={(event) => setRecordedAt(event.target.value)}
            />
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
        <Button type="submit" variant="gold" disabled={busy || Boolean(validation)}>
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
  return (
    <section className="report-panel">
      <h2>
        <History size={21} />
        Verlauf · {branchName}
      </h2>
      {!readings.length ? (
        <div className="report-empty">
          <History size={32} />
          <p>Für diesen Standort sind noch keine Ablesungen gespeichert.</p>
        </div>
      ) : (
        <div className="reader-history">
          {readings.map((reading) => (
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
                {Number(reading.value).toLocaleString("de-DE")} {reading.unit}
              </b>
              {reading.note && <p>{reading.note}</p>}
            </article>
          ))}
        </div>
      )}
    </section>
  );
}
