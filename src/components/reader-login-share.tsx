import { useId, useMemo, useRef, useState } from "react";
import { Check, Copy, Mail, MessageCircle, Share2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  createReaderLoginShareText,
  isReaderShareCancellation,
} from "@/lib/reader-login-share";

import { readerEmail } from "@/lib/reader-email";

type ReaderLoginShareProps = {
  alias: string | null | undefined;
  active?: boolean;
  startPassword?: string;
  size?: "default" | "sm";
};

type CopyState = "idle" | "copied" | "manual";

export function ReaderLoginShare({ alias, startPassword, active = true, size = "default" }: ReaderLoginShareProps) {
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const textareaId = useId();
  const [choicesOpen, setChoicesOpen] = useState(false);
  const [sharing, setSharing] = useState(false);
  const [feedback, setFeedback] = useState("");
  const [feedbackIsError, setFeedbackIsError] = useState(false);
  const [fallbackOpen, setFallbackOpen] = useState(false);
  const [copyState, setCopyState] = useState<CopyState>("idle");

  const shareText = useMemo(() => {
    if (!active) return null;
    try {
      return createReaderLoginShareText(alias, startPassword);
    } catch {
      return null;
    }
  }, [active, alias, startPassword]);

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

  const downloadEmail = async () => {
    if (!shareText) return;
    try {
      const file = await readerEmail(shareText);
      const url = URL.createObjectURL(file);
      const link = document.createElement("a");
      link.href = url;
      link.download = "TNC-Anmeldung.eml";
      document.body.append(link);
      link.click();
      link.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 30000);
      setFeedbackIsError(false);
      setFeedback("Öffnen Sie TNC-Anmeldung.eml in Ihrem Mailprogramm und tragen Sie den Empfänger ein.");
    } catch {
      setFeedbackIsError(true);
      setFeedback("Der E-Mail-Entwurf konnte nicht erstellt werden. Bitte versuchen Sie es erneut.");
    }
  };

  const copyText = async () => {
    if (!shareText) return;
    try {
      if (!navigator.clipboard?.writeText) throw new Error("clipboard unavailable");
      await navigator.clipboard.writeText(shareText);
      setCopyState("copied");
      setFeedback("Nachricht kopiert.");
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

  if (startPassword) {
    return (
      <div className="handover-share">
        <Button type="button" variant="gold" disabled={!shareText} aria-expanded={choicesOpen}
          onClick={() => setChoicesOpen(open => !open)}>
          <Share2 size={17} /> Teilen
        </Button>
        {choicesOpen && shareText && (
          <div className="handover-channels" role="group" aria-label="Versandweg">
            <Button type="button" variant="outline" onClick={() => void downloadEmail()}>
              <Mail size={17} /> E-Mail mit QR-Code
            </Button>
            <Button type="button" variant="outline" asChild>
              <a href={`whatsapp://send?text=${encodeURIComponent(shareText)}`}>
                <MessageCircle size={17} /> WhatsApp
              </a>
            </Button>
          </div>
        )}
        {feedback && <small role={feedbackIsError ? "alert" : "status"}>{feedback}</small>}
      </div>
    );
  }

  return (
    <div className="reader-login-share">
      <Button type="button" variant="gold" size={size} disabled={!shareText} onClick={() => void downloadEmail()}>
        <Mail size={17} /> E-Mail mit QR-Code
      </Button>
      <Button
        type="button"
        variant="outline"
        size={size}
        disabled={!shareText || sharing}
        onClick={() => void share()}
        title={!active ? "Der Zugriff ist gesperrt." : !shareText ? "Gültiger Benutzername erforderlich." : undefined}
      >
        <Share2 size={size === "sm" ? 15 : 17} />
        {sharing ? "Teilen wird geöffnet …" : "Anmeldedaten teilen"}
      </Button>
      {shareText && (
        <Button type="button" variant="outline" size={size} asChild>
          <a target="_blank" rel="noopener noreferrer" href={`https://wa.me/?text=${encodeURIComponent(createReaderLoginShareText(alias))}`}>
            <MessageCircle size={17} /> WhatsApp
          </a>
        </Button>
      )}
      {!shareText && (
        <small className="reader-login-share-unavailable">
          {!active ? "Gesperrte Zugänge können nicht geteilt werden." : "Gültiger Benutzername erforderlich."}
        </small>
      )}
      <small>Ein neues Startkennwort erhalten Sie über „Startkennwort neu“.</small>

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
