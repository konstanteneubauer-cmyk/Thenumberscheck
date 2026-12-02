import { useId, useMemo, useRef, useState } from "react";
import { Check, Copy, Share2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  createReaderLoginShareText,
  isReaderShareCancellation,
} from "@/lib/reader-login-share";

type ReaderLoginShareProps = {
  alias: string | null | undefined;
  active?: boolean;
  size?: "default" | "sm";
};

type CopyState = "idle" | "copied" | "manual";

export function ReaderLoginShare({ alias, active = true, size = "default" }: ReaderLoginShareProps) {
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const textareaId = useId();
  const [sharing, setSharing] = useState(false);
  const [feedback, setFeedback] = useState("");
  const [feedbackIsError, setFeedbackIsError] = useState(false);
  const [fallbackOpen, setFallbackOpen] = useState(false);
  const [copyState, setCopyState] = useState<CopyState>("idle");

  const shareText = useMemo(() => {
    if (!active) return null;
    try {
      return createReaderLoginShareText(alias);
    } catch {
      return null;
    }
  }, [active, alias]);

  const showFallback = (message: string) => {
    setFeedback(message);
    setFeedbackIsError(false);
    setFallbackOpen(true);
    setCopyState("idle");
  };

  const share = async () => {
    if (!shareText || sharing) return;
    setFeedback("");
    setFeedbackIsError(false);
    setFallbackOpen(false);
    setCopyState("idle");

    if (typeof navigator.share !== "function") {
      showFallback("Direktes Teilen ist hier nicht verfügbar. Kopieren Sie stattdessen den Text.");
      return;
    }

    setSharing(true);
    try {
      await navigator.share({ text: shareText });
      setFeedback("Anmeldedaten zum Teilen übergeben.");
    } catch (error) {
      if (isReaderShareCancellation(error)) {
        setFeedback("Teilen abgebrochen. Es wurde nichts kopiert.");
      } else {
        showFallback("Direktes Teilen hat nicht funktioniert. Kopieren Sie stattdessen den Text.");
      }
    } finally {
      setSharing(false);
    }
  };

  const copyText = async () => {
    if (!shareText) return;
    try {
      if (!navigator.clipboard?.writeText) throw new Error("clipboard unavailable");
      await navigator.clipboard.writeText(shareText);
      setCopyState("copied");
      setFeedback("Text kopiert. Das Startkennwort ist nicht enthalten.");
      setFeedbackIsError(false);
    } catch {
      setCopyState("manual");
      setFeedback(
        "Automatisches Kopieren wurde verweigert. Der Text ist markiert; kopieren Sie ihn mit Strg+C beziehungsweise ⌘+C oder über das Handy-Menü.",
      );
      setFeedbackIsError(true);
      textareaRef.current?.focus();
      textareaRef.current?.select();
    }
  };

  return (
    <div className="reader-login-share">
      <Button
        type="button"
        variant="gold"
        size={size}
        disabled={!shareText || sharing}
        onClick={() => void share()}
        title={!active ? "Der Zugriff ist gesperrt." : !shareText ? "Gültiger Benutzername erforderlich." : undefined}
      >
        <Share2 size={size === "sm" ? 15 : 17} />
        {sharing ? "Teilen wird geöffnet …" : "Anmeldedaten teilen"}
      </Button>
      {!shareText && (
        <small className="reader-login-share-unavailable">
          {!active ? "Gesperrte Zugänge können nicht geteilt werden." : "Gültiger Benutzername erforderlich."}
        </small>
      )}
      <small>Nur Benutzername und Anmeldeadresse – ohne Kennwort.</small>

      {feedback && (
        <p className="reader-login-share-feedback" role={feedbackIsError ? "alert" : "status"}>
          {feedback}
        </p>
      )}

      {fallbackOpen && shareText && (
        <div className="reader-login-share-fallback">
          <label htmlFor={textareaId}>Text zum Kopieren</label>
          <textarea
            id={textareaId}
            ref={textareaRef}
            value={shareText}
            readOnly
            rows={3}
            onFocus={(event) => event.currentTarget.select()}
            aria-label="Anmeldedaten zum Kopieren"
          />
          <Button type="button" variant="outline" size="sm" onClick={() => void copyText()}>
            {copyState === "copied" ? <Check size={15} /> : <Copy size={15} />}
            {copyState === "copied" ? "Text kopiert" : "Text kopieren"}
          </Button>
        </div>
      )}
    </div>
  );
}
