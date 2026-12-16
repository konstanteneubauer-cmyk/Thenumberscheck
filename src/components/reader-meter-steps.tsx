import { useEffect, useState } from "react";
import { ImageIcon, ScanLine } from "lucide-react";
import { formatDateDe } from "@/lib/account-auth";
import { decimalSum } from "@/lib/decimal-quantity";
import { formatReadingValue } from "@/lib/reading-value";
import { readingPhoto } from "@/lib/reading-photo";
import { Button } from "./ui/button";
import { MeterPhotoPreview } from "./reader-meter-photo";

type Stand = { value: number | string; recorded_at: string; unit: string };

export function MeterSummary({
  previous,
  amount,
  unit,
  loading,
  invalidTime,
  reset,
}: {
  previous: Stand | null;
  amount: number | null;
  unit: string;
  loading: boolean;
  invalidTime: boolean;
  reset: boolean;
}) {
  const consumption =
    previous && previous.unit === unit && amount !== null && !reset
      ? decimalSum([amount, -Number(previous.value)])
      : null;
  return (
    <dl className="reader-meter-values">
      <div>
        <dt>Letzter Stand</dt>
        <dd>{previous ? `${formatReadingValue(previous.value)} ${previous.unit}` : "–"}</dd>
        <dd className="reader-meter-date">
          {previous
            ? formatDateDe(previous.recorded_at)
            : invalidTime
              ? "Zeit prüfen"
              : loading
                ? "Wird geladen …"
                : "Kein Vorwert"}
        </dd>
      </div>
      <div>
        <dt>Aktuell</dt>
        <dd>{amount === null ? "–" : `${formatReadingValue(amount)} ${unit}`}</dd>
      </div>
      <div aria-live="polite">
        <dt>Verbrauch</dt>
        <dd>{consumption === null ? "–" : `${formatReadingValue(consumption)} ${unit}`}</dd>
      </div>
    </dl>
  );
}

export function MeterStep({ step }: { step: 1 | 2 | 3 }) {
  return (
    <h3 className="reader-meter-step">
      <span>{step}</span>
      {step === 1 ? "Zähler fotografieren" : step === 2 ? "Angaben prüfen" : "Speichern"}
      {step === 1 && <small>optional</small>}
    </h3>
  );
}

export function PhotoSuggestion({
  file,
  type,
  onAccept,
}: {
  file: File;
  type: "strom" | "wasser";
  onAccept: (value: string) => void;
}) {
  const [scan, setScan] = useState<{ file: File; value?: string | null; failed?: boolean }>();
  const current = scan?.file === file ? scan : null;
  useEffect(() => {
    if (!current || current.value !== undefined) return;
    const controller = new AbortController();
    const { signal } = controller;
    const timeout = window.setTimeout(() => {
      controller.abort();
      setScan({ file, value: null, failed: true });
    }, 30_000);
    void import("@/lib/meter-photo-ocr")
      .then(({ scanMeter }) => scanMeter(file, signal, type))
      .then((value) => {
        if (!signal.aborted) setScan({ file, value });
      })
      .catch(() => {
        if (!signal.aborted) setScan({ file, value: null, failed: true });
      })
      .finally(() => window.clearTimeout(timeout));
    return () => {
      window.clearTimeout(timeout);
      controller.abort();
    };
  }, [current, file, type]);
  return (
    <div className="mb-3 grid gap-2 text-sm" role="status">
      {current?.value ? (
        <>
          <p>Bitte den Vorschlag mit dem Foto vergleichen.</p>
          <Button
            type="button"
            variant="gold"
            className="reader-photo-action flex-wrap gap-y-0.5"
            onClick={() => onAccept(current.value!)}
          >
            <span className="reader-photo-value">
              {current.value} {type === "strom" ? "kWh" : "m³"}
            </span>{" "}
            übernehmen
          </Button>
        </>
      ) : current?.failed ? (
        <p>Fotoerkennung nicht verfügbar. Bitte den Wert von Hand eingeben.</p>
      ) : current?.value === null ? (
        <p>
          Kein eindeutiger Stand erkannt. Bitte die ganze Ziffernreihe mit Einheit fotografieren
          oder den Wert von Hand eingeben.
        </p>
      ) : (
        <Button
          type="button"
          variant="gold"
          className="reader-photo-action"
          disabled={!!current}
          onClick={() => setScan({ file })}
        >
          <ScanLine /> {current ? "Foto wird gelesen …" : "Stand aus Foto lesen"}
        </Button>
      )}
    </div>
  );
}

export function SavedMeterPhoto({ path }: { path: string }) {
  const [url, setUrl] = useState("");
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  async function toggle() {
    if (url) return setUrl("");
    setBusy(true);
    setFailed(false);
    try {
      setUrl(await readingPhoto(path));
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="col-span-full max-w-sm">
      <Button
        type="button"
        className="justify-self-start"
        variant="outline"
        aria-expanded={!!url}
        disabled={busy}
        onClick={toggle}
      >
        <ImageIcon />
        {busy ? "Wird geladen …" : url ? "Foto schließen" : "Foto ansehen"}
      </Button>
      {failed && <p role="alert">Das Foto konnte nicht geladen werden.</p>}
      {url && <MeterPhotoPreview url={url} />}
    </div>
  );
}
