import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { CheckCircle2, Eye, EyeOff, Info, LogOut, MailCheck } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { AppShell } from "@/components/app-shell";
import { AccessStatusCard } from "@/components/cloud-workspace";
import {
  isEmailIdentifier,
  resolveLoginEmail,
  validateLogin,
} from "@/lib/admin-auth";
import { checkAccountAccess, validateRegistration, type AccountAccess } from "@/lib/account-auth";
import { getConfirmationRedirectUrl, needsEmailConfirmation, requestAuthEmail } from "@/lib/auth-email";
import {
  getPasswordResetRedirectUrl,
  PASSWORD_RESET_REQUEST_NOTICE,
  PASSWORD_RESET_SUCCESS_NOTICE,
  validateResetEmail,
} from "@/lib/password-reset";

export const Route = createFileRoute("/anmelden")({
  ssr: false,
  validateSearch: (search: Record<string, unknown>): { reset?: "request" | "success" } =>
    search["reset"] === "request" || search["reset"] === "success" ? { reset: search["reset"] } : {},
  head: () => ({
    meta: [
      { title: "TheNumbersCheck – Anmelden & Registrieren" },
      { name: "description", content: "Melden Sie sich bei TheNumbersCheck an oder registrieren Sie Ihr Unternehmen." },
      { property: "og:title", content: "TheNumbersCheck – Anmelden & Registrieren" },
      { property: "og:description", content: "Zugang für Unternehmen, Standorte und Administratoren." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
      { name: "robots", content: "noindex" },
    ],
  }),
  pendingComponent: () => (
    <AppShell setup>
      <div className="auth-stage auth-stage-centered">
        <p role="status" className="loading-note">Anmeldestatus wird geprüft …</p>
      </div>
    </AppShell>
  ),
  component: LoginPage,
});

function LoginPage() {
  const navigate = useNavigate();
  const { reset } = Route.useSearch();
  const [tab, setTab] = useState<"login" | "register">("login");
  const [forgotOpen, setForgotOpen] = useState(reset === "request");
  const [company, setCompany] = useState("");
  const [email, setEmail] = useState("");
  const [resetEmail, setResetEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [errors, setErrors] = useState<{ company?: string; email?: string; password?: string }>({});
  const [formError, setFormError] = useState("");
  const [notice, setNotice] = useState(reset === "success" ? PASSWORD_RESET_SUCCESS_NOTICE : "");
  const [noticeTone, setNoticeTone] = useState<"info" | "success">(reset === "success" ? "success" : "info");
  const [loading, setLoading] = useState(false);
  const [access, setAccess] = useState<AccountAccess | null>(null);
  const [confirmationEmail, setConfirmationEmail] = useState("");
  const [confirmationModalOpen, setConfirmationModalOpen] = useState(false);
  const requestInFlight = useRef(false);

  useEffect(() => {
    checkAccountAccess().then(setAccess).catch(() => setAccess({ kind: "anonymous" }));
  }, []);

  useEffect(() => {
    if (reset === "request") {
      setTab("login");
      setForgotOpen(true);
      setErrors({});
      setFormError("");
      setNotice("");
      setNoticeTone("info");
    } else if (reset === "success") {
      setTab("login");
      setForgotOpen(false);
      setErrors({});
      setFormError("");
      setNotice(PASSWORD_RESET_SUCCESS_NOTICE);
      setNoticeTone("success");
    }
  }, [reset]);

  const switchTab = (next: "login" | "register") => {
    if (requestInFlight.current) return;
    setConfirmationModalOpen(false);
    setConfirmationEmail("");
    setTab(next);
    setForgotOpen(false);
    setErrors({});
    setFormError("");
    setNotice("");
    setNoticeTone("info");
  };

  const openForgotPassword = () => {
    if (requestInFlight.current) return;
    setConfirmationModalOpen(false);
    setConfirmationEmail("");
    setResetEmail(email.trim());
    setForgotOpen(true);
    setErrors({});
    setFormError("");
    setNotice("");
    setNoticeTone("info");
  };

  const closeForgotPassword = () => {
    if (requestInFlight.current) return;
    setConfirmationModalOpen(false);
    setForgotOpen(false);
    setErrors({});
    setFormError("");
    setNotice("");
    setNoticeTone("info");
    if (reset) {
      navigate({ to: "/anmelden", replace: true });
    }
  };

  const submitForgotPassword = async (e: FormEvent) => {
    e.preventDefault();
    if (requestInFlight.current) return;
    setFormError("");
    setNotice("");
    setNoticeTone("info");

    const emailError = validateResetEmail(resetEmail);
    if (emailError) {
      setErrors({ email: emailError });
      return;
    }
    setErrors({});
    requestInFlight.current = true;
    setLoading(true);
    try {
      const redirectTo = getPasswordResetRedirectUrl(window.location.origin, import.meta.env.BASE_URL);
      const error = await requestAuthEmail(supabase.auth, "recovery", resetEmail, redirectTo);
      if (error) {
        setFormError(error);
        return;
      }
      setNotice(`${PASSWORD_RESET_REQUEST_NOTICE} Bitte prüfen Sie auch Ihren Spamordner.`);
      setNoticeTone("info");
    } finally {
      requestInFlight.current = false;
      setLoading(false);
    }
  };

  const resendConfirmation = async () => {
    const activeEmail = email.trim();
    if (requestInFlight.current || confirmationEmail !== activeEmail || !confirmationEmail) return;
    requestInFlight.current = true;
    setLoading(true);
    setFormError("");
    setNotice("");
    setNoticeTone("info");
    try {
      const error = await requestAuthEmail(supabase.auth, "signup", confirmationEmail, getConfirmationRedirectUrl(window.location.origin));
      if (error) setFormError(error);
      else setNotice("Wenn für diese E-Mail-Adresse eine Bestätigung aussteht, erhalten Sie eine Bestätigungs-E-Mail. Bitte prüfen Sie auch Ihren Spamordner. Die Adminfreigabe erfolgt unabhängig davon.");
    } finally {
      requestInFlight.current = false;
      setLoading(false);
    }
  };

  const redirectForAccess = (result: AccountAccess) => {
    if (result.kind === "admin") navigate({ to: "/administrator/registrierungsantraege" });
    else if (result.kind === "company_member" && result.role === "leitung") navigate({ to: "/dashboard" });
    else if (result.kind === "company_member" && result.role === "filialleiter") navigate({ to: "/ablesung" });
  };

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (requestInFlight.current) return;
    setFormError("");
    setNotice("");
    setConfirmationEmail("");

    requestInFlight.current = true;
    try {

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
          emailRedirectTo: getConfirmationRedirectUrl(window.location.origin),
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
        "Wenn Ihre Registrierung eine E-Mail-Bestätigung benötigt, erhalten Sie eine Bestätigungs-E-Mail. Bitte öffnen Sie den Link und prüfen Sie auch Ihren Spamordner. Anschließend ist zusätzlich eine separate Freigabe durch den TheNumbersCheck-Administrator erforderlich; die E-Mail-Bestätigung allein schaltet den Unternehmenszugang nicht frei.",
      );
      setConfirmationEmail(email.trim());
      setNoticeTone("info");
      setConfirmationModalOpen(true);
      return;
    }

    const found = validateLogin(email, password);
    setErrors(found);
    if (found.email || found.password) return;

    setLoading(true);
    const loginEmail = await resolveLoginEmail(email, password).catch(() => null);
    const { error } = loginEmail
      ? await supabase.auth.signInWithPassword({ email: loginEmail, password })
      : { error: { code: "invalid_credentials" } as { code?: string } };
    if (error) {
      setLoading(false);
      if (needsEmailConfirmation(error) && isEmailIdentifier(email)) {
        setConfirmationEmail(email.trim());
        setFormError("Ihre E-Mail-Adresse ist noch nicht bestätigt. Bitte öffnen Sie den Link in Ihrer Bestätigungs-E-Mail und prüfen Sie auch den Spamordner. Danach ist für den Unternehmenszugang zusätzlich die separate Adminfreigabe erforderlich.");
      } else {
        setFormError("Anmeldung fehlgeschlagen. Bitte E-Mail bzw. Benutzernamen und Passwort prüfen oder es später erneut versuchen.");
      }
      return;
    }
    const result = await checkAccountAccess().catch((): AccountAccess => ({ kind: "no_access", userId: "" }));
    setLoading(false);
    setPassword("");
    setAccess(result);
    redirectForAccess(result);
    } catch {
      setFormError("Die Anfrage konnte nicht abgeschlossen werden. Bitte prüfen Sie Ihre Internetverbindung und versuchen Sie es erneut.");
    } finally {
      requestInFlight.current = false;
      setLoading(false);
    }
  };

  const signOut = async () => {
    setLoading(true);
    await supabase.auth.signOut();
    setLoading(false);
    setAccess({ kind: "anonymous" });
    setConfirmationModalOpen(false);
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
                  <Link to="/ablesung">Zur Zählerstandserfassung</Link>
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
          {forgotOpen ? (
            <>
              <div className="auth-card-head">
                <h2>Passwort vergessen?</h2>
                <p>Geben Sie Ihre E-Mail-Adresse ein. Wir senden Ihnen einen Link für ein neues Passwort.</p>
              </div>

              {notice && (
                <p className="auth-notice" role="status">
                  <Info size={17} aria-hidden="true" />
                  <span>{notice}</span>
                </p>
              )}

              <form onSubmit={submitForgotPassword} noValidate className="auth-form">
                <div className="auth-field">
                  <label htmlFor="auth-reset-email">E-Mail</label>
                  <input
                    id="auth-reset-email"
                    type="email"
                    autoComplete="email"
                    value={resetEmail}
                    disabled={loading}
                    onChange={(e) => {
                      setResetEmail(e.target.value);
                      setErrors(({ email: _, ...rest }) => rest);
                    }}
                    aria-invalid={!!errors.email}
                    aria-describedby={errors.email ? "auth-reset-email-error" : undefined}
                  />
                  {errors.email && (
                    <span id="auth-reset-email-error" role="alert" className="field-error">
                      {errors.email}
                    </span>
                  )}
                </div>

                {formError && <p role="alert" className="field-error">{formError}</p>}

                <Button type="submit" variant="gold" className="auth-submit" disabled={loading}>
                  {loading ? "Link wird angefordert …" : "Link anfordern"}
                </Button>

                <button type="button" className="auth-text-link auth-back-link" onClick={closeForgotPassword}>
                  Zurück zur Anmeldung
                </button>
              </form>
            </>
          ) : (
            <>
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
                <p className={"auth-notice" + (noticeTone === "success" ? " is-success" : "")} role="status">
                  {noticeTone === "success" ? (
                    <CheckCircle2 size={17} aria-hidden="true" />
                  ) : (
                    <Info size={17} aria-hidden="true" />
                  )}
                  <span>{notice}</span>
                </p>
              )}

              <form onSubmit={submit} noValidate className="auth-form">
                {tab === "register" && (
                  <div className="auth-field">
                    <label htmlFor="auth-company">Name des Unternehmens</label>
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
                  <label htmlFor="auth-email">{tab === "login" ? "E-Mail oder Benutzername" : "E-Mail"}</label>
                  <input
                    id="auth-email"
                    type={tab === "login" ? "text" : "email"}
                    autoComplete={tab === "login" ? "username" : "email"}
                    autoCapitalize="none"
                    value={email}
                    onChange={(e) => { setEmail(e.target.value); setConfirmationEmail(""); setFormError(""); setNotice(""); setErrors(({ email: _, ...rest }) => rest); }}
                    disabled={loading}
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
                  {tab === "login" && (
                    <div className="auth-forgot-row">
                      <button type="button" className="auth-text-link" onClick={openForgotPassword}>
                        Passwort vergessen?
                      </button>
                    </div>
                  )}
                </div>

                {tab === "register" && (
                  <p className="auth-approval-hint">
                    <Info size={16} aria-hidden="true" />
                    <span>Der Zugang wird nach Prüfung durch TheNumbersCheck freigeschaltet.</span>
                  </p>
                )}

                {formError && <p role="alert" className="field-error">{formError}</p>}

                {confirmationEmail && confirmationEmail === email.trim() && (
                  <Button type="button" variant="outline" disabled={loading} onClick={resendConfirmation}>
                    Bestätigungsmail erneut senden
                  </Button>
                )}

                <Button type="submit" variant="gold" className="auth-submit" disabled={loading}>
                  {loading
                    ? tab === "register" ? "Antrag wird gesendet …" : "Anmeldung läuft …"
                    : tab === "register" ? "Registrieren" : "Anmelden"}
                </Button>
              </form>
            </>
          )}
        </section>
      </div>

      <AlertDialog open={confirmationModalOpen} onOpenChange={setConfirmationModalOpen}>
        <AlertDialogContent className="auth-confirm-dialog">
          <AlertDialogHeader>
            <AlertDialogTitle className="auth-confirm-title">
              <MailCheck size={26} aria-hidden="true" />
              <span>Bitte bestätigen Sie Ihre E-Mail-Adresse in Ihrem Postfach.</span>
            </AlertDialogTitle>
            <AlertDialogDescription asChild>
              <p className="auth-confirm-spam-note">Noch nicht angekommen? Bitte im Spam-Ordner nachsehen.</p>
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogAction className="button-gold auth-confirm-ok">Verstanden</AlertDialogAction>
        </AlertDialogContent>
      </AlertDialog>
    </AppShell>
  );
}
