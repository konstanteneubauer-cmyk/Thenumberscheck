import { useEffect, useRef, useState } from "react";
import { ImagePlus } from "lucide-react";
import { Button } from "./ui/button";
import type { ImportedOffer } from "@/lib/offer-screenshot";

export function OfferScreenshotImport({ apply }: { apply: (offer: ImportedOffer) => void }) {
  const input = useRef<HTMLInputElement>(null);
  const active = useRef<AbortController | null>(null);
  const [loading, setLoading] = useState(false);
  const [message, setMessage] = useState("");
  const [offer, setOffer] = useState<ImportedOffer | null>(null);
  useEffect(() => () => active.current?.abort(), []);

  function cancel() {
    active.current?.abort();
    active.current = null;
    setLoading(false);
    setOffer(null);
    setMessage("");
  }

  async function read(file: File) {
    cancel();
    if (!["image/png", "image/jpeg", "image/webp"].includes(file.type)) {
      setMessage("Bitte ein Bild im Format PNG, JPG oder WebP wählen.");
      return;
    }
    const controller = new AbortController();
    active.current = controller;
    setLoading(true);
    try {
      const { scanOfferScreenshot } = await import("@/lib/offer-screenshot-ocr");
      const found = await scanOfferScreenshot(file, controller.signal);
      if (controller.signal.aborted) return;
      if (Object.values(found).some(Boolean)) setOffer(found);
      else
        setMessage(
          "Keine eindeutigen Preisangaben erkannt. Wählen Sie die Preisdetails eines einzelnen Tarifs oder geben Sie die Werte ein.",
        );
    } catch {
      if (!controller.signal.aborted)
        setMessage(
          "Das Bild konnte nicht gelesen werden. Sie können ein anderes Bild wählen oder die Werte eingeben.",
        );
    } finally {
      if (active.current === controller) {
        active.current = null;
        setLoading(false);
      }
    }
  }

  return (
    <div className="tariff-screenshot">
      <Button variant="gold" type="button" onClick={() => input.current?.click()}>
        <ImagePlus aria-hidden="true" /> Screenshot auslesen
      </Button>
      <input
        type="file"
        ref={input}
        hidden
        accept="image/png,image/jpeg,image/webp"
        aria-label="Screenshot des Stromangebots"
        onChange={(event) => {
          const file = event.target.files?.[0];
          event.target.value = "";
          if (file) void read(file);
        }}
      />
      <small>
        Wählen Sie einen Screenshot mit Preisdetails und sichtbarer Quelle für einen einzelnen
        Tarif. Das Bild bleibt auf Ihrem Gerät.
      </small>
      <div role="status">{loading ? "Screenshot wird ausgelesen …" : message}</div>
      {offer && (
        <div className="tariff-preview">
          <h3>Erkannte Werte prüfen</h3>
          <dl>
            <div>
              <dt>Arbeitspreis</dt>
              <dd>{offer.newRate ? offer.newRate + " ct/kWh" : "Bitte ergänzen"}</dd>
            </div>
            <div>
              <dt>Grundpreis pro Jahr</dt>
              <dd>{offer.newBase ? offer.newBase + " €/Jahr" : "Bitte ergänzen"}</dd>
            </div>
            <div>
              <dt>Einmaliger Wechselbonus</dt>
              <dd>{offer.bonus ? offer.bonus + " €" : "Bitte prüfen"}</dd>
            </div>
          </dl>
          <p>
            Beim Übernehmen ersetzen diese Werte die drei Angebotsfelder. Fehlende Angaben bleiben
            leer.
          </p>
        </div>
      )}
      {(offer || loading) && (
        <div className="tariff-actions">
          {offer && (
            <Button
              variant="gold"
              type="button"
              onClick={() => {
                apply(offer);
                setOffer(null);
                setMessage("Angebotsfelder aktualisiert. Sie können die Werte korrigieren.");
              }}
            >
              Werte übernehmen
            </Button>
          )}
          <button type="button" className="sp-hint-link" onClick={cancel}>
            Abbrechen
          </button>
        </div>
      )}
    </div>
  );
}
