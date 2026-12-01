import { useEffect, useRef, useState, type FormEvent } from "react";
import { CheckCircle2, Info, UserRound } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  fetchOwnLoginAlias,
  setOwnLoginAlias,
  validateLoginAlias,
  type OwnLoginAliasState,
} from "@/lib/admin-auth";

export function OwnAliasPanel({
  userId,
  initialEditing = false,
  initialAliasInput = "",
  initialError = "",
  initialSuccess = "",
}: {
  userId: string;
  initialEditing?: boolean;
  initialAliasInput?: string;
  initialError?: string;
  initialSuccess?: string;
}) {
  const [state, setState] = useState<OwnLoginAliasState | null>(null);
  const [editing, setEditing] = useState(initialEditing);
  const [aliasInput, setAliasInput] = useState(initialAliasInput);
  const [error, setError] = useState(initialError);
  const [success, setSuccess] = useState(initialSuccess);
  const [saving, setSaving] = useState(false);
  const inFlight = useRef(false);

  useEffect(() => {
    let active = true;
    setState(null);
    fetchOwnLoginAlias()
      .then((loaded) => {
        if (!active) return;
        setState(loaded);
        if (!initialAliasInput && loaded.alias) {
          setAliasInput(loaded.alias);
        }
      })
      .catch(() => {
        if (active) setState({ alias: null, requestedAlias: null });
      });
    return () => {
      active = false;
    };
  }, [userId, initialAliasInput]);

  const openEditor = () => {
    setEditing(true);
    setError("");
    setSuccess("");
    if (!aliasInput && state?.alias) {
      setAliasInput(state.alias);
    }
  };

  const cancelEditor = () => {
    if (inFlight.current) return;
    setEditing(false);
    setError("");
    setAliasInput(state?.alias ?? "");
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (inFlight.current) return;
    setError("");
    setSuccess("");

    const validationError = validateLoginAlias(aliasInput);
    if (validationError) {
      setError(validationError);
      return;
    }

    inFlight.current = true;
    setSaving(true);
    try {
      const result = await setOwnLoginAlias(aliasInput);
      if (result.error || !result.alias) {
        setError(result.error ?? "Der Benutzername konnte nicht gespeichert werden.");
        return;
      }
      setState({ alias: result.alias, requestedAlias: null });
      setAliasInput(result.alias);
      setEditing(false);
      setSuccess(`Benutzername „${result.alias}“ wurde gespeichert.`);
    } finally {
      inFlight.current = false;
      setSaving(false);
    }
  };

  return (
    <section className="own-alias-box" aria-label="Benutzername verwalten">
      <div className="own-alias-head">
        <span className="own-alias-label">
          <UserRound size={16} aria-hidden="true" />
          <span>
            {state === null
              ? "Benutzername wird geladen …"
              : state.alias
                ? <>Benutzername: <strong>{state.alias}</strong></>
                : "Noch kein Benutzername festgelegt"}
          </span>
        </span>
        {!editing && state !== null && (
          <button type="button" className="auth-text-link auth-subtle-link" onClick={openEditor}>
            {state.alias ? "Benutzernamen ändern" : "Benutzernamen festlegen"}
          </button>
        )}
      </div>

      {state && !state.alias && state.requestedAlias && (
        <p className="auth-notice" role="status">
          <Info size={17} aria-hidden="true" />
          <span>
            Ihr bei der Registrierung gewünschter Benutzername „{state.requestedAlias}“ ist bereits vergeben.
            Sie können sich weiterhin mit Ihrer E-Mail-Adresse anmelden oder hier direkt einen anderen
            Benutzernamen festlegen.
          </span>
        </p>
      )}

      {success && (
        <p className="auth-notice is-success" role="status">
          <CheckCircle2 size={17} aria-hidden="true" />
          <span>{success}</span>
        </p>
      )}

      {editing && (
        <form onSubmit={handleSubmit} noValidate className="own-alias-form">
          <div className="auth-field">
            <label htmlFor="own-alias-input">Eigener Benutzername</label>
            <input
              id="own-alias-input"
              type="text"
              autoComplete="username"
              autoCapitalize="none"
              maxLength={30}
              value={aliasInput}
              disabled={saving}
              placeholder="z. B. mein.betrieb"
              onChange={(e) => {
                setAliasInput(e.target.value);
                setError("");
              }}
              aria-invalid={!!error}
              aria-describedby={error ? "own-alias-error" : "own-alias-hint"}
            />
            <span id="own-alias-hint" className="auth-field-hint">
              3–30 Zeichen (Buchstaben, Ziffern, Punkt, Bindestrich oder Unterstrich). Groß- und Kleinschreibung
              werden nicht unterschieden.
            </span>
            {error && (
              <span id="own-alias-error" role="alert" className="field-error">
                {error}
              </span>
            )}
          </div>
          <div className="own-alias-actions">
            <Button type="submit" variant="gold" disabled={saving}>
              {saving ? "Wird gespeichert …" : "Benutzernamen speichern"}
            </Button>
            <Button type="button" variant="outline" disabled={saving} onClick={cancelEditor}>
              Abbrechen
            </Button>
          </div>
        </form>
      )}
    </section>
  );
}