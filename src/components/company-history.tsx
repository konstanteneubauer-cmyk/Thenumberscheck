import { clearSaveNotice, showSaved } from "@/lib/save-notice";
import "./savings.css";
import { Calendar } from "lucide-react";
import { PeriodDropdowns } from "./period-dropdowns";
import { useEffect, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Button } from "./ui/button";
import { formatDateDe } from "@/lib/account-auth";
import { useHistoryMonth } from "@/hooks/use-history-month";
import { firstHistoryMonth } from "@/lib/history-window";
import { savingsDay } from "@/lib/savings";
import { recordLevel, type StockLevel } from "@/lib/stock-levels";
import { countedUnit } from "@/lib/material-unit";
import { formatReadingValue, validateReadingAmount } from "@/lib/reading-value";
import { listenForReadingChanges, notifyReadingChange } from "@/lib/reading-changes";
import {
  earliestReadingTime,
  localDateTimeValue,
  parseReadingValue,
  readingValueHint,
  validateReading,
  type ReadingType,
} from "@/lib/reader-workspace";
import {
  loadSiteReadings,
  manageReading,
  readingPhoto,
  type HistoryCursor,
  type SiteReading,
} from "@/lib/company-readings";

const categories = { strom: "Strom", wasser: "Wasser", betriebsmittel: "Betriebsmittel" } as const;
const monthLabel = (month: string) =>
  new Date(2000, Number(month) - 1).toLocaleString("de-DE", { month: "long" });
const deltaAmount = (value: number, unit: string) =>
  value.toLocaleString("de-DE", { maximumFractionDigits: 6 }) + " " + countedUnit(value, unit);

export function CompanyHistory({
  site,
  userId,
  companyId,
}: {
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
    queryFn: async ({ signal }) => {
      const result: SiteReading[] = [];
      let cursor: HistoryCursor | null = null;
      do {
        signal.throwIfAborted();
        const page = await loadSiteReadings(site.id, cursor, type);
        result.push(...page.readings);
        cursor = page.next;
      } while (cursor);
      return result;
    },
    refetchInterval: 15000,
  });
  useEffect(
    () =>
      listenForReadingChanges(() => {
        void client.invalidateQueries({ queryKey: ["site-readings", userId, companyId, site.id] });
      }),
    [client, site.id, userId, companyId],
  );

  const levels = new Map<string, StockLevel<SiteReading>>();
  const keyOf = (r: SiteReading) =>
    (r.material_id ?? r.reading_type) + ":" + Date.parse(r.recorded_at);
  for (const reading of history.data ?? []) recordLevel(levels, keyOf(reading), reading);
  const conflict = (reading: SiteReading) => levels.get(keyOf(reading))?.reading === null;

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
          {!filtered.length && <p>Für diese Auswahl sind keine Ablesungen vorhanden.</p>}
          {filtered.slice(0, limit).map(({ reading, period, older }, index) => {
            const delta =
              older &&
              type !== "betriebsmittel" &&
              older.unit === reading.unit &&
              !conflict(reading) &&
              !conflict(older) &&
              Date.parse(reading.recorded_at) > Date.parse(older.recorded_at)
                ? Number(reading.value) - Number(older.value)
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
                  reading={reading}
                  branch={site.id}
                  earliest={earliest}
                  delta={delta}
                  conflict={conflict(reading)}
                  onChanged={() => {
                    notifyReadingChange();
                    void client.invalidateQueries();
                  }}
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
  reading,
  branch,
  earliest,
  delta,
  conflict,
  onChanged,
}: {
  reading: SiteReading;
  branch: string;
  earliest: string;
  delta: number | null;
  conflict: boolean;
  onChanged: () => void;
}) {
  const [action, setAction] = useState<"edit" | "delete" | "photo" | null>(null);
  const [original, setOriginal] = useState(reading);
  const [value, setValue] = useState("");
  const [when, setWhen] = useState("");
  const [note, setNote] = useState("");
  const [photo, setPhoto] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const amountError =
    action === "edit"
      ? validateReadingAmount({ value, readingType: original.reading_type, unit: original.unit })
      : null;
  const valueHint = amountError ?? readingValueHint(value, original.unit);
  function start(next: "edit" | "delete") {
    setOriginal(reading);
    // Keep decimals unambiguous when saving an existing value such as 1.623.
    setValue(
      Number(reading.value).toLocaleString("de-DE", {
        useGrouping: false,
        maximumSignificantDigits: 21,
      }),
    );
    setNote(reading.note ?? "");
    setWhen(localDateTimeValue(new Date(reading.recorded_at)));
    setError("");
    setAction(next);
  }
  async function save() {
    if (busy) return;
    clearSaveNotice();
    const timestamp =
      when === localDateTimeValue(new Date(original.recorded_at)) ? original.recorded_at : when;
    if (action === "edit") {
      const invalid = validateReading({
        value,
        recordedAt: timestamp,
        note,
        readingType: original.reading_type,
        unit: original.unit,
        materialId: original.material_id,
      });
      if (invalid) {
        setError(invalid);
        return;
      }
    }
    setBusy(true);
    setError("");
    try {
      await manageReading(
        branch,
        original,
        action === "delete"
          ? null
          : {
              value: parseReadingValue(value),
              recordedAt: new Date(timestamp).toISOString(),
              note: note.trim() || null,
            },
      );
      if (action === "edit") showSaved();
      setAction(null);
      onChanged();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Änderung nicht gespeichert.");
    } finally {
      setBusy(false);
    }
  }
  async function showPhoto() {
    if (!reading.photo_path) return;
    setBusy(true);
    setError("");
    setPhoto("");
    setAction("photo");
    try {
      setPhoto(await readingPhoto(reading.photo_path));
    } catch {
      setError("Das Foto konnte nicht geladen werden.");
    } finally {
      setBusy(false);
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
          <Button variant="outline" onClick={() => start("edit")}>
            Bearbeiten
          </Button>
          <Button variant="outline" onClick={() => start("delete")}>
            Ablesung löschen
          </Button>
        </div>
      )}
      {action === "edit" && (
        <div className="setup-field mt-3">
          <label>
            Wert ({reading.unit})
            <input
              disabled={busy}
              inputMode="decimal"
              value={value}
              onChange={(e) => {
                setValue(e.target.value);
                setError("");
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
              disabled={busy}
              type="datetime-local"
              min={earliest}
              value={when}
              onChange={(e) => setWhen(e.target.value)}
            />
          </label>
          <label className="report-field">
            Notiz
            <textarea
              disabled={busy}
              maxLength={2000}
              value={note}
              onChange={(e) => setNote(e.target.value)}
            />
          </label>
        </div>
      )}
      {action === "photo" && photo && (
        <img
          src={photo}
          alt="Foto der Ablesung"
          className="max-h-96 object-contain my-3"
          onError={() => setError("Das Foto konnte nicht angezeigt werden.")}
        />
      )}
      {action === "delete" && <p className="mt-3">Diese Ablesung wirklich löschen?</p>}
      {error && <p role="alert">{error}</p>}
      {action && (
        <div className="header-actions flex-wrap mt-3">
          {action !== "photo" && (
            <Button variant="gold" disabled={busy || Boolean(amountError)} onClick={save}>
              {action === "delete" ? "Endgültig löschen" : "Speichern"}
            </Button>
          )}
          <Button
            variant="outline"
            disabled={busy}
            onClick={() => {
              setAction(null);
              setError("");
            }}
          >
            {action === "photo" ? "Schließen" : "Abbrechen"}
          </Button>
        </div>
      )}
    </article>
  );
}
