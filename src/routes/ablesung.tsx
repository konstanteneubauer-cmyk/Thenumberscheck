import { RecentReadings } from "@/components/recent-readings";
import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import {
  ClipboardList,
  Eye,
  EyeOff,
  History,
  KeyRound,
  LogOut,
  ShieldX,
} from "lucide-react";
import { ReadingForm, ReadingHistory } from "@/components/reading-form";
import { AppShell } from "@/components/app-shell";
import { Button } from "@/components/ui/button";
import { supabase } from "@/integrations/supabase/client";
import { checkAccountAccess, type AccountAccess } from "@/lib/account-auth";
import {
  completeReaderPasswordChange,
  ensureReaderPasswordChangeSession,
  loadReaderWorkspace,
  validateReaderPassword,
  type ReaderWorkspace,
} from "@/lib/reader-workspace";

export const Route = createFileRoute("/ablesung")({
  ssr: false,
  head: () => ({
    meta: [
      { title: "TheNumbersCheck – Zählerstände" },
      {
        name: "description",
        content: "Zählerstände und Verlauf des persönlich zugewiesenen Standorts.",
      },
      { property: "og:title", content: "TheNumbersCheck – Zählerstände" },
      {
        property: "og:description",
        content: "Mobile Verbrauchserfassung für zugewiesene Ableser.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
      { name: "robots", content: "noindex" },
    ],
  }),
  component: ReaderPage,
});

function ReaderPage() {
  const navigate = useNavigate();
  const [access, setAccess] = useState<AccountAccess | null>(null);
  const [workspace, setWorkspace] = useState<ReaderWorkspace | null>(null);
  const [loadError, setLoadError] = useState("");
  const [tab, setTab] = useState<"capture" | "history">("capture");
  const [password, setPassword] = useState("");
  const [confirmation, setConfirmation] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [feedback, setFeedback] = useState("");
  const [busy, setBusy] = useState(false);
  const [signingOut, setSigningOut] = useState(false);

  const loadSequence = useRef(0);
  const load = useCallback(async () => {
    const sequence = ++loadSequence.current;
    setLoadError("");
    try {
      const next = await loadReaderWorkspace();
      if (sequence === loadSequence.current) setWorkspace(next);
    } catch (error) {
      if (sequence !== loadSequence.current) return;
      setWorkspace(null);
      setLoadError(
        error instanceof Error ? error.message : "Ihre Standortdaten konnten nicht geladen werden.",
      );
    }
  }, []);

  useEffect(() => {
    checkAccountAccess()
      .then(async (result) => {
        setAccess(result);
        if (result.kind === "company_member" && result.role === "filialleiter") await load();
      })
      .catch(() => setAccess({ kind: "anonymous" }));
  }, [load]);

  useEffect(() => {
    if (access?.kind !== "company_member" || access.role !== "filialleiter") return;
    let pending = false;
    const refresh = () => {
      if (pending || document.hidden) return;
      pending = true;
      void load().finally(() => { pending = false; });
    };
    const interval = tab === "history" ? window.setInterval(refresh, 2000) : undefined;
    window.addEventListener("focus", refresh);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      window.clearInterval(interval);
      window.removeEventListener("focus", refresh);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [access, load, tab]);

  const signOut = async () => {
    setSigningOut(true);
    await supabase.auth.signOut();
    navigate({ to: "/anmelden", replace: true });
  };

  const submitPassword = async (event: FormEvent) => {
    event.preventDefault();
    if (busy) return;
    const validation = validateReaderPassword(password, confirmation);
    setFeedback("");
    if (validation) {
      setLoadError(validation);
      return;
    }
    setLoadError("");
    setBusy(true);
    try {
      await ensureReaderPasswordChangeSession();
      const { error } = await supabase.auth.updateUser({ password });
      if (error)
        throw new Error(
          "Das neue Kennwort konnte nicht gespeichert werden. Bitte versuchen Sie es erneut.",
        );
      await completeReaderPasswordChange();
      setPassword("");
      setConfirmation("");
      setFeedback(
        "Ihr persönliches Kennwort ist gespeichert. Sie können jetzt Zählerstände erfassen.",
      );
      await load();
    } catch (error) {
      setLoadError(
        error instanceof Error ? error.message : "Das Kennwort konnte nicht gespeichert werden.",
      );
    } finally {
      setBusy(false);
    }
  };

  if (!access)
    return (
      <AppShell>
        <p className="loading-note">Standortzugang wird geprüft …</p>
      </AppShell>
    );
  if (access.kind === "anonymous")
    return (
      <AppShell setup>
        <section className="setup-card auth-status-card">
          <h1>Anmeldung erforderlich</h1>
          <p>Melden Sie sich mit Ihrem persönlichen Benutzernamen und Startkennwort an.</p>
          <Button variant="gold" asChild>
            <Link to="/anmelden">Zur Anmeldung</Link>
          </Button>
        </section>
      </AppShell>
    );
  if (access.kind !== "company_member" || access.role !== "filialleiter")
    return (
      <AppShell setup>
        <section className="setup-card auth-status-card">
          <ShieldX size={28} />
          <h1>Kein Ableser-Zugang</h1>
          <p>Diese Erfassung ist nur für einen aktiv zugewiesenen persönlichen Ableser-Zugang.</p>
          <Button variant="outline" onClick={signOut}>
            Abmelden
          </Button>
        </section>
      </AppShell>
    );

  if (workspace?.must_change_password)
    return (
      <AppShell setup>
        <div className="auth-stage">
          <div className="auth-intro">
            <span className="auth-accent-bar" />
            <h1>
              Eigenes Kennwort
              <br />
              festlegen
            </h1>
          </div>
          <section className="auth-card" aria-label="Eigenes Kennwort festlegen">
            <div className="auth-card-head">
              <KeyRound size={25} />
              <h2>Willkommen, {workspace.alias ?? "Ableser"}</h2>
              <p>
                {workspace.company.name} · {workspace.branch.name}
              </p>
              <p>
                Vor der ersten Ablesung und nach jedem Startkennwort-Reset ist ein eigenes Kennwort
                erforderlich.
              </p>
            </div>
            <form className="auth-form" onSubmit={submitPassword} noValidate>
              <div className="auth-field">
                <label htmlFor="reader-password">Eigenes Kennwort</label>
                <div className="auth-password-wrap">
                  <input
                    id="reader-password"
                    type={showPassword ? "text" : "password"}
                    autoComplete="new-password"
                    value={password}
                    onChange={(event) => setPassword(event.target.value)}
                  />
                  <button
                    type="button"
                    className="auth-eye-btn"
                    aria-label={showPassword ? "Kennwort verbergen" : "Kennwort anzeigen"}
                    onClick={() => setShowPassword((current) => !current)}
                  >
                    {showPassword ? <EyeOff /> : <Eye />}
                  </button>
                </div>
                <span className="auth-field-hint">
                  Mindestens 12 Zeichen mit Groß- und Kleinbuchstaben sowie einer Ziffer.
                </span>
              </div>
              <div className="auth-field">
                <label htmlFor="reader-password-confirm">Kennwort wiederholen</label>
                <input
                  id="reader-password-confirm"
                  type={showPassword ? "text" : "password"}
                  autoComplete="new-password"
                  value={confirmation}
                  onChange={(event) => setConfirmation(event.target.value)}
                />
              </div>
              {loadError && (
                <p className="field-error" role="alert">
                  {loadError}
                </p>
              )}
              <Button variant="gold" type="submit" disabled={busy}>
                {busy ? "Kennwort wird gespeichert …" : "Kennwort speichern & weiter"}
              </Button>
            </form>
          </section>
        </div>
      </AppShell>
    );

  return (
    <AppShell>
      <header className="dashboard-header">
        <div className="page-heading">
          <h1>Zählerstände</h1>
          <p>
            {access.companyName} · {workspace?.branch.name ?? "Zugewiesener Standort"}
          </p>
        </div>
        <Button variant="outline" onClick={signOut} disabled={signingOut}>
          <LogOut size={16} />
          Abmelden
        </Button>
      </header>
      {loadError && !workspace ? (
        <section className="setup-card dashboard-empty" role="alert">
          <ShieldX size={28} />
          <h2>Standortzugang nicht verfügbar</h2>
          <p>{loadError}</p>
          <Button variant="outline" onClick={load}>
            Erneut prüfen
          </Button>
        </section>
      ) : !workspace ? (
        <p className="loading-note">Ihr Standort wird geladen …</p>
      ) : (
        <>
          <div className="reader-branch-note">
            <ClipboardList size={20} />
            <div>
              <strong>
                {workspace.branch.name}
                {workspace.branch.city ? ` · ${workspace.branch.city}` : ""}
              </strong>
              <span>
                Sie können ausschließlich diesen Ihnen persönlich zugewiesenen Standort sehen und
                bearbeiten.
              </span>
            </div>
          </div>
          <div className="reader-tabs" role="tablist" aria-label="Ableserbereich">
            <button
              role="tab"
              aria-selected={tab === "capture"}
              className={tab === "capture" ? "is-active" : ""}
              onClick={() => setTab("capture")}
            >
              <ClipboardList size={18} />
              Erfassen
            </button>
            <button
              role="tab"
              aria-selected={tab === "history"}
              className={tab === "history" ? "is-active" : ""}
              onClick={() => setTab("history")}
            >
              <History size={18} />
              Verlauf
            </button>
          </div>
          {feedback && (
            <p className="cloud-feedback reader-feedback" role="status">
              {feedback}
            </p>
          )}
          {loadError && (
            <p className="field-error" role="alert">
              {loadError}
            </p>
          )}
          <div hidden={tab !== "capture"}>
            <ReadingForm
              key={workspace.branch.id}
              branchId={workspace.branch.id}
              materials={workspace.materials}
              onStart={() => { setLoadError(""); setFeedback(""); }}
              onSaved={() => {
                setFeedback("Die Ablesung wurde sicher für Ihren zugewiesenen Standort gespeichert.");
                void load();
              }}
            />
          </div>
          {tab === "capture" && <RecentReadings branches={[workspace.branch]} />}
          {tab === "history" && (
            <ReadingHistory branchName={workspace.branch.name} readings={workspace.readings} />
          )}
        </>
      )}
    </AppShell>
  );
}
