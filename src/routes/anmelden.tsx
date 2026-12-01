import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useEffect, useState, type FormEvent } from "react";
import { Eye, EyeOff, Info, LogOut } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { AppShell } from "@/components/app-shell";
import { AccessStatusCard } from "@/components/cloud-workspace";
import { validateLogin } from "@/lib/admin-auth";
import { checkAccountAccess, validateRegistration, type AccountAccess } from "@/lib/account-auth";

export const Route = createFileRoute("/anmelden")({
  ssr: false,
  head: () => ({
    meta: [
      { title: "TheNumbersCheck – Anmelden & Registrieren" },
      { name: "description", content: "Melden Sie sich bei TheNumbersCheck an oder registrieren Sie Ihr Unternehmen." },
      { property: "og:title", content: "TheNumbersCheck – Anmelden & Registrieren" },
      { property: "og:description", content: "Zugang für Unternehmen, Filialen und Administratoren." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
      { name: "robots", content: "noindex" },
    ],
  }),
  component: LoginPage,
});

function LoginPage() {
  const navigate = useNavigate();
  const [tab, setTab] = useState<"login" | "register">("login");
  const [company, setCompany] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [errors, setErrors] = useState<{ company?: string; email?: string; password?: string }>({});
  const [formError, setFormError] = useState("");
  const [notice, setNotice] = useState("");
  const [loading, setLoading] = useState(false);
  const [access, setAccess] = useState<AccountAccess | null>(null);

  useEffect(() => {
    checkAccountAccess().then(setAccess).catch(() => setAccess({ kind: "anonymous" }));
  }, []);

  const switchTab = (next: "login" | "register") => {
    setTab(next);
    setErrors({});
    setFormError("");
    setNotice("");
  };

  const redirectForAccess = (result: AccountAccess) => {
    if (result.kind === "admin") navigate({ to: "/administrator/registrierungsantraege" });
    else if (result.kind === "company_member" && result.role === "leitung") navigate({ to: "/dashboard" });
    else if (result.kind === "company_member" && result.role === "filialleiter") navigate({ to: "/filialen" });
  };

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setFormError("");
    setNotice("");

    if (tab === "register") {
      const found = validateRegistration(company, email, password);
      setErrors(found);
      if (found.company || found.email || found.password) return;

      setLoading(true);
      const trimmedCompany = company.trim();
      const { data, error } = await supabase.auth.signUp({
        email: email.trim(),
        password,
        options: {
          data: { tnc_registration_company: trimmedCompany },
          emailRedirectTo: new URL("/anmelden", window.location.origin).href,
        },
      });
      if (error) {
        setLoading(false);
        setFormError("Registrierung fehlgeschlagen. Bitte prüfen Sie Ihre Angaben oder versuchen Sie es später erneut.");
        return;
      }
      if (data.session) {
        await supabase.rpc("tnc_submit_registration_request", { p_company_name: trimmedCompany });
        const result = await checkAccountAccess().catch((): AccountAccess => ({ kind: "anonymous" }));
        setLoading(false);
        setPassword("");
        setAccess(result);
        return;
      }
      setLoading(false);
      setPassword("");
      setCompany("");
      setTab("login");
      setNotice(
        "Ihr Registrierungsantrag wurde eingereicht. Bitte bestätigen Sie Ihre E-Mail-Adresse über den zugesandten Link. Der Zugang wird nach Prüfung durch TheNumbersCheck freigeschaltet.",
      );
      return;
    }

    const found = validateLogin(email, password);
    setErrors(found);
    if (found.email || found.password) return;

    setLoading(true);
    const { error } = await supabase.auth.signInWithPassword({ email: email.trim(), password });
    if (error) {
      setLoading(false);
      setFormError("Anmeldung fehlgeschlagen. Bitte E-Mail, Passwort und E-Mail-Bestätigung prüfen.");
      return;
    }
    const result = await checkAccountAccess().catch((): AccountAccess => ({ kind: "no_access", userId: "" }));
    setLoading(false);
    setPassword("");
    setAccess(result);
    redirectForAccess(result);
  };

  const signOut = async () => {
    setLoading(true);
    await supabase.auth.signOut();
    setLoading(false);
    setAccess({ kind: "anonymous" });
    setNotice("");
    setFormError("");
  };

  if (access === null) {
    return (
      <AppShell setup>
        <div className="auth-stage">
          <p role="status" className="loading-note">Anmeldestatus wird geprüft …</p>
        </div>
      </AppShell>
    );
  }

  if (access.kind === "pending" || access.kind === "rejected" || access.kind === "no_access") {
    return (
      <AppShell setup>
        <div className="auth-stage auth-stage-centered">
          <AccessStatusCard access={access} onSignOut={signOut} signingOut={loading} />
        </div>
      </AppShell>
    );
  }

  if (access.kind === "admin" || access.kind === "company_member") {
    return (
      <AppShell setup>
        <div className="auth-stage auth-stage-centered">
          <section className="setup-card auth-status-card" role="status">
            <h1>Bereits angemeldet</h1>
            <p>
              {access.kind === "admin"
                ? "Sie sind als Administrator angemeldet."
                : `Sie sind für ${access.companyName} angemeldet.`}
            </p>
            <div className="auth-status-actions">
              {access.kind === "admin" ? (
                <Button variant="gold" asChild>
                  <Link to="/administrator/registrierungsantraege">Zu den Registrierungsanträgen</Link>
                </Button>
              ) : access.role === "leitung" ? (
                <Button variant="gold" asChild>
                  <Link to="/dashboard">Zum Unternehmens-Dashboard</Link>
                </Button>
              ) : (
                <Button variant="gold" asChild>
                  <Link to="/filialen">Zur zugewiesenen Filiale</Link>
                </Button>
              )}
              <Button type="button" variant="outline" disabled={loading} onClick={signOut}>
                <LogOut size={16} aria-hidden="true" />
                {loading ? "Wird abgemeldet …" : "Abmelden"}
              </Button>
            </div>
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
            Ihr Unternehmen
            <br />
            bei TheNumbersCheck
          </h1>
        </div>

        <section className="auth-card" aria-label="Anmeldung und Registrierung">
          <div className="auth-tabs" role="tablist" aria-label="Zugangsart">
            <button
              type="button"
              role="tab"
              aria-selected={tab === "login"}
              className={"auth-tab" + (tab === "login" ? " is-active" : "")}
              onClick={() => switchTab("login")}
            >
              Anmelden
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={tab === "register"}
              className={"auth-tab" + (tab === "register" ? " is-active" : "")}
              onClick={() => switchTab("register")}
            >
              Registrieren
            </button>
          </div>

          {notice && (
            <p className="auth-notice" role="status">
              <Info size={17} aria-hidden="true" />
              <span>{notice}</span>
            </p>
          )}

          <form onSubmit={submit} noValidate className="auth-form">
            {tab === "register" && (
              <div className="auth-field">
                <label htmlFor="auth-company">Unternehmensname</label>
                <input
                  id="auth-company"
                  type="text"
                  autoComplete="organization"
                  maxLength={120}
                  value={company}
                  onChange={(e) => { setCompany(e.target.value); setErrors(({ company: _, ...rest }) => rest); }}
                  aria-invalid={!!errors.company}
                  aria-describedby={errors.company ? "auth-company-error" : undefined}
                />
                {errors.company && <span id="auth-company-error" role="alert" className="field-error">{errors.company}</span>}
              </div>
            )}

            <div className="auth-field">
              <label htmlFor="auth-email">E-Mail</label>
              <input
                id="auth-email"
                type="email"
                autoComplete="email"
                value={email}
                onChange={(e) => { setEmail(e.target.value); setErrors(({ email: _, ...rest }) => rest); }}
                aria-invalid={!!errors.email}
                aria-describedby={errors.email ? "auth-email-error" : undefined}
              />
              {errors.email && <span id="auth-email-error" role="alert" className="field-error">{errors.email}</span>}
            </div>

            <div className="auth-field">
              <label htmlFor="auth-password">Passwort</label>
              <div className="auth-password-wrap">
                <input
                  id="auth-password"
                  type={showPassword ? "text" : "password"}
                  autoComplete={tab === "register" ? "new-password" : "current-password"}
                  value={password}
                  onChange={(e) => { setPassword(e.target.value); setErrors(({ password: _, ...rest }) => rest); }}
                  aria-invalid={!!errors.password}
                  aria-describedby={errors.password ? "auth-password-error" : undefined}
                />
                <button
                  type="button"
                  className="auth-eye-btn"
                  aria-label={showPassword ? "Passwort verbergen" : "Passwort anzeigen"}
                  aria-pressed={showPassword}
                  onClick={() => setShowPassword((v) => !v)}
                >
                  {showPassword ? <EyeOff size={20} aria-hidden="true" /> : <Eye size={20} aria-hidden="true" />}
                </button>
              </div>
              {errors.password && <span id="auth-password-error" role="alert" className="field-error">{errors.password}</span>}
            </div>

            {tab === "register" && (
              <p className="auth-approval-hint">
                <Info size={16} aria-hidden="true" />
                <span>Der Zugang wird nach Prüfung durch TheNumbersCheck freigeschaltet.</span>
              </p>
            )}

            {formError && <p role="alert" className="field-error">{formError}</p>}

            <button type="submit" className="auth-submit" disabled={loading}>
              {loading
                ? tab === "register" ? "Antrag wird gesendet …" : "Anmeldung läuft …"
                : tab === "register" ? "Registrieren" : "Anmelden"}
            </button>
          </form>
        </section>
      </div>
    </AppShell>
  );
}
