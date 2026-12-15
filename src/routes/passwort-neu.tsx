import { clearSaveNotice, showSaved } from "@/lib/save-notice";
import { createFileRoute, Link } from "@tanstack/react-router";
import { useEffect, useState, type FormEvent } from "react";
import { AlertTriangle, Eye, EyeOff } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { AppShell } from "@/components/app-shell";
import {
  extractImplicitSessionTokens,
  getPasswordLinkLocation,
  isInviteLinkParams,
  parseRecoveryLinkParams,
  validateNewPassword,
} from "@/lib/password-reset";

export const Route = createFileRoute("/passwort-neu")({
  ssr: false,
  head: () => ({
    meta: [
      { title: "TheNumbersCheck – Neues Passwort setzen" },
      { name: "description", content: "Legen Sie über Ihren Wiederherstellungslink ein neues Passwort für TheNumbersCheck fest." },
      { property: "og:title", content: "TheNumbersCheck – Neues Passwort setzen" },
      { property: "og:description", content: "Neues Passwort für Ihr TheNumbersCheck-Konto festlegen." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
      { name: "robots", content: "noindex" },
    ],
  }),
  pendingComponent: () => (
    <AppShell setup>
      <div className="auth-stage auth-stage-centered">
        <p role="status" className="loading-note">Wiederherstellungslink wird geprüft …</p>
      </div>
    </AppShell>
  ),
  component: PasswordResetPage,
});

type RecoveryState = "checking" | "ready" | "invalid" | "saved";

function PasswordResetPage() {
  const [recoveryState, setRecoveryState] = useState<RecoveryState>("checking");
  const [isInviteFlow, setIsInviteFlow] = useState(false);
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirm, setShowConfirm] = useState(false);
  const [errors, setErrors] = useState<{ password?: string; confirmPassword?: string }>({});
  const [formError, setFormError] = useState("");
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    let active = true;
    let recoveredByEvent = false;
    const loc = getPasswordLinkLocation(window.location.pathname, window.location.search, window.location.hash);
    const parsed = parseRecoveryLinkParams(loc.search, loc.hash);
    const inviteLink = isInviteLinkParams(loc.search, loc.hash);
    if (inviteLink) setIsInviteFlow(true);

    const cleanUrl = () => {
      if (window.location.hash || window.location.search) {
        window.history.replaceState(null, "", window.location.pathname);
      }
    };

    const markReady = () => {
      if (!active) return;
      recoveredByEvent = true;
      cleanUrl();
      setRecoveryState("ready");
    };

    const { data: authSub } = supabase.auth.onAuthStateChange((event, session) => {
      if (
        session &&
        (event === "PASSWORD_RECOVERY" ||
          (parsed.kind === "implicit_recovery" && (event === "SIGNED_IN" || event === "INITIAL_SESSION")))
      ) {
        markReady();
      }
    });

    const verifyRecovery = async () => {
      if (parsed.kind === "error") {
        cleanUrl();
        if (active) setRecoveryState("invalid");
        return;
      }

      if (parsed.kind === "pkce_code") {
        const { data, error } = await supabase.auth.exchangeCodeForSession(parsed.code);
        cleanUrl();
        if (!active) return;
        setRecoveryState(!error && data.session ? "ready" : "invalid");
        return;
      }

      if (parsed.kind === "token_hash") {
        const { data, error } = await supabase.auth.verifyOtp({
          token_hash: parsed.tokenHash,
          type: parsed.otpType,
        });
        cleanUrl();
        if (!active) return;
        setRecoveryState(!error && data.session ? "ready" : "invalid");
        return;
      }

      if (parsed.kind === "implicit_recovery") {
        const tokens = extractImplicitSessionTokens(loc.hash);
        const { data: sessionData } = await supabase.auth.getSession();
        if (!active || recoveredByEvent) return;
        if (sessionData.session) {
          const { data: userData, error: userError } = await supabase.auth.getUser();
          if (!active || recoveredByEvent) return;
          if (!userError && userData.user) {
            markReady();
            return;
          }
        }
        if (tokens) {
          const { data: setData, error: setError } = await supabase.auth.setSession({
            access_token: tokens.accessToken,
            refresh_token: tokens.refreshToken,
          });
          if (!active || recoveredByEvent) return;
          if (!setError && setData.session) {
            const { data: userData, error: userError } = await supabase.auth.getUser();
            if (!active || recoveredByEvent) return;
            if (!userError && userData.user) {
              markReady();
              return;
            }
          }
        }
        // Give Supabase's async URL hash initialization a brief moment to emit PASSWORD_RECOVERY
        await new Promise((resolve) => setTimeout(resolve, 400));
        if (!active || recoveredByEvent) return;
        const { data: retrySession } = await supabase.auth.getSession();
        if (!active || recoveredByEvent) return;
        if (retrySession.session) {
          const { data: userData, error: userError } = await supabase.auth.getUser();
          if (!active || recoveredByEvent) return;
          if (!userError && userData.user) {
            markReady();
            return;
          }
        }
        cleanUrl();
        setRecoveryState("invalid");
        return;
      }

      // No recovery parameters in URL: only allow if Supabase emitted PASSWORD_RECOVERY
      await supabase.auth.getSession();
      if (!active || recoveredByEvent) return;
      setRecoveryState("invalid");
    };

    void verifyRecovery();

    return () => {
      active = false;
      authSub.subscription.unsubscribe();
    };
  }, []);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (saving || recoveryState !== "ready") return;
    clearSaveNotice();
    setFormError("");

    const found = validateNewPassword(password, confirmPassword);
    setErrors(found);
    if (found.password || found.confirmPassword) return;

    setSaving(true);
    const { error } = await supabase.auth.updateUser({ password });
    if (error) {
      setSaving(false);
      const msg = error.message?.toLowerCase() ?? "";
      if (msg.includes("session") || msg.includes("expired") || msg.includes("jwt")) {
        setRecoveryState("invalid");
      } else if (msg.includes("same password") || msg.includes("different from the old")) {
        setFormError("Bitte wählen Sie ein anderes Passwort als Ihr bisheriges.");
      } else {
        setFormError("Das Passwort konnte nicht gespeichert werden. Bitte fordern Sie ggf. einen neuen Link an.");
      }
      return;
    }

    await supabase.auth.signOut();
    setSaving(false);
    setPassword("");
    setConfirmPassword("");
    setRecoveryState("saved");
    showSaved();
  };

  if (recoveryState === "checking") {
    return (
      <AppShell setup>
        <div className="auth-stage auth-stage-centered">
          <p role="status" className="loading-note">Wiederherstellungslink wird geprüft …</p>
        </div>
      </AppShell>
    );
  }

  if (recoveryState === "saved") {
    return (
      <AppShell setup>
        <div className="auth-stage auth-stage-centered">
          <section className="auth-card" aria-label="Passwort">
            <div className="auth-card-head">
              <h1>Neues Passwort</h1>
              <p>Sie können sich jetzt mit Ihrem neuen Passwort anmelden.</p>
            </div>
            <Link to="/anmelden" replace className="auth-submit auth-submit-link">
              Zur Anmeldung
            </Link>
          </section>
        </div>
      </AppShell>
    );
  }

  if (recoveryState === "invalid") {
    return (
      <AppShell setup>
        <div className="auth-stage auth-stage-centered">
          <section className="auth-card" aria-label="Ungültiger Wiederherstellungslink">
            <div className="auth-card-head">
              <h1>Link ungültig oder abgelaufen</h1>
              <p>
                Dieser Link zum Zurücksetzen Ihres Passworts ist ungültig oder bereits abgelaufen. Bitte fordern Sie einen neuen Link an.
              </p>
            </div>

            <p className="auth-notice is-error" role="alert">
              <AlertTriangle size={17} aria-hidden="true" />
              <span>Ein neues Passwort kann nur über einen gültigen Wiederherstellungslink gespeichert werden.</span>
            </p>

            <Link to="/anmelden" search={{ reset: "request" }} className="auth-submit auth-submit-link">
              Neuen Link anfordern
            </Link>

            <Link to="/anmelden" className="auth-text-link auth-back-link">
              Zurück zur Anmeldung
            </Link>
          </section>
        </div>
      </AppShell>
    );
  }

  return (
    <AppShell setup>
      <div className="auth-stage">
        <div className="auth-intro">
          <span className="auth-accent-bar" aria-hidden="true" />
          <h1>
            Neues Passwort
            <br />
            für TheNumbersCheck
          </h1>
        </div>

        <section className="auth-card" aria-label="Neues Passwort festlegen">
          <div className="auth-card-head">
            <h2>{isInviteFlow ? "Erstpasswort festlegen" : "Neues Passwort setzen"}</h2>
            <p>
              {isInviteFlow
                ? "Wählen Sie Ihr persönliches Passwort mit mindestens 8 Zeichen, um Ihre Einladung abzuschließen."
                : "Wählen Sie ein neues Passwort mit mindestens 8 Zeichen."}
            </p>
          </div>

          <form onSubmit={submit} noValidate className="auth-form">
            <div className="auth-field">
              <label htmlFor="reset-password">Neues Passwort</label>
              <div className="auth-password-wrap">
                <input
                  id="reset-password"
                  type={showPassword ? "text" : "password"}
                  autoComplete="new-password"
                  value={password}
                  onChange={(e) => {
                    setPassword(e.target.value);
                    setErrors(({ password: _, ...rest }) => rest);
                  }}
                  aria-invalid={!!errors.password}
                  aria-describedby={errors.password ? "reset-password-error" : undefined}
                />
                <button
                  type="button"
                  className="auth-eye-btn"
                  aria-label={showPassword ? "Neues Passwort verbergen" : "Neues Passwort anzeigen"}
                  aria-pressed={showPassword}
                  onClick={() => setShowPassword((v) => !v)}
                >
                  {showPassword ? <EyeOff size={20} aria-hidden="true" /> : <Eye size={20} aria-hidden="true" />}
                </button>
              </div>
              {errors.password && (
                <span id="reset-password-error" role="alert" className="field-error">
                  {errors.password}
                </span>
              )}
            </div>

            <div className="auth-field">
              <label htmlFor="reset-password-confirm">Passwort wiederholen</label>
              <div className="auth-password-wrap">
                <input
                  id="reset-password-confirm"
                  type={showConfirm ? "text" : "password"}
                  autoComplete="new-password"
                  value={confirmPassword}
                  onChange={(e) => {
                    setConfirmPassword(e.target.value);
                    setErrors(({ confirmPassword: _, ...rest }) => rest);
                  }}
                  aria-invalid={!!errors.confirmPassword}
                  aria-describedby={errors.confirmPassword ? "reset-password-confirm-error" : undefined}
                />
                <button
                  type="button"
                  className="auth-eye-btn"
                  aria-label={showConfirm ? "Passwortwiederholung verbergen" : "Passwortwiederholung anzeigen"}
                  aria-pressed={showConfirm}
                  onClick={() => setShowConfirm((v) => !v)}
                >
                  {showConfirm ? <EyeOff size={20} aria-hidden="true" /> : <Eye size={20} aria-hidden="true" />}
                </button>
              </div>
              {errors.confirmPassword && (
                <span id="reset-password-confirm-error" role="alert" className="field-error">
                  {errors.confirmPassword}
                </span>
              )}
            </div>

            {formError && (
              <p role="alert" className="field-error">
                {formError}
              </p>
            )}

            <button type="submit" className="auth-submit" disabled={saving}>
              {saving ? "Passwort wird gespeichert …" : "Passwort speichern"}
            </button>
          </form>
        </section>
      </div>
    </AppShell>
  );
}