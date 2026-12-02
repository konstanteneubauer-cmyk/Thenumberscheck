import { useEffect, useRef, useState, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import { checkAccountAccess } from "@/lib/account-auth";
import { fetchOwnLoginAlias, setOwnLoginAlias, validateLoginAlias, type OwnLoginAliasState } from "@/lib/admin-auth";

export function OwnAliasPanel({ userId }: { userId: string }) {
  const [saved, setSaved] = useState<OwnLoginAliasState | null>(null);
  const [input, setInput] = useState("");
  const [loadFailed, setLoadFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");
  const [saving, setSaving] = useState(false);
  const inFlight = useRef(false);

  useEffect(() => {
    let current = true;
    setLoadFailed(false);
    fetchOwnLoginAlias().then((result) => {
      if (current) {
        setSaved(result);
        setInput(result.alias ?? "");
      }
    }).catch(() => {
      if (current) setLoadFailed(true);
    });
    return () => { current = false; };
  }, [userId, attempt]);

  async function save(event: FormEvent) {
    event.preventDefault();
    if (!saved || inFlight.current) return;
    const invalid = validateLoginAlias(input);
    setError(invalid ?? "");
    setSuccess("");
    if (invalid) return;
    inFlight.current = true;
    setSaving(true);
    try {
      const access = await checkAccountAccess();
      if (access.kind !== "company_member" || access.role !== "leitung" || access.userId !== userId) {
        setError("Ihr Zugang hat sich geändert. Bitte melden Sie sich erneut an.");
        return;
      }
      const result = await setOwnLoginAlias(input);
      if (result.error || !result.alias) {
        setError(result.error ?? "Der Benutzername konnte nicht gespeichert werden.");
        return;
      }
      setSaved({ alias: result.alias, requestedAlias: null });
      setInput(result.alias);
      setSuccess(`Benutzername „${result.alias}“ wurde gespeichert.`);
    } catch {
      setError("Speichern fehlgeschlagen. Bitte prüfen Sie Ihre Verbindung und versuchen Sie es erneut.");
    } finally {
      inFlight.current = false;
      setSaving(false);
    }
  }

  return (
    <section className="setup-card settings-alias-card" aria-labelledby="own-alias-title">
      <header>
        <h2 id="own-alias-title">Persönlicher Benutzername</h2>
        <p>Mit diesem Benutzernamen können Sie sich bei TheNumbersCheck anmelden. Die Anmeldung mit Ihrer E-Mail-Adresse ist weiterhin möglich.</p>
      </header>
      {loadFailed ? (
        <>
          <p role="alert" className="field-error">Der Benutzername konnte nicht geladen werden.</p>
          <Button type="button" variant="gold" onClick={() => setAttempt((value) => value + 1)}>Erneut versuchen</Button>
        </>
      ) : saved ? (
        <form className="own-alias-form" onSubmit={save} noValidate>
          {saved.requestedAlias && !saved.alias && (
            <p className="auth-notice" role="status">Ihr früher gewünschter Benutzername „{saved.requestedAlias}“ ist bereits vergeben. Bitte wählen Sie einen anderen.</p>
          )}
          <div className="auth-field">
            <label htmlFor="own-alias-input">Benutzername</label>
            <input id="own-alias-input" type="text" autoComplete="username" autoCapitalize="none"
              spellCheck={false} maxLength={30} disabled={saving} value={input}
              onChange={(event) => { setInput(event.target.value); setError(""); setSuccess(""); }}
              aria-invalid={!!error} aria-describedby={error ? "own-alias-error" : undefined} />
            {error && <span id="own-alias-error" role="alert" className="field-error">{error}</span>}
          </div>
          <Button type="submit" variant="gold" disabled={saving || (!!saved.alias && input.trim() === saved.alias)}>
            {saving ? "Wird gespeichert …" : saved.alias ? "Änderung speichern" : "Benutzernamen festlegen"}
          </Button>
          {success && <p className="auth-notice is-success" role="status">{success}</p>}
        </form>
      ) : <p className="loading-note" role="status">Benutzername wird geladen …</p>}
    </section>
  );
}
