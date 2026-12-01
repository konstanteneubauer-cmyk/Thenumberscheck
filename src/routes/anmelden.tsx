import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useEffect, useState, type FormEvent } from "react";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { AppShell } from "@/components/app-shell";
import { checkAdminAccess, validateLogin, type AdminAccess } from "@/lib/admin-auth";

export const Route = createFileRoute("/anmelden")({
  ssr: false,
  head: () => ({ meta: [{ title: "TheNumbersCheck – Anmelden" }, { name: "robots", content: "noindex" }] }),
  component: LoginPage,
});

function LoginPage() {
  const navigate = useNavigate();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [errors, setErrors] = useState<{ email?: string; password?: string }>({});
  const [formError, setFormError] = useState("");
  const [loading, setLoading] = useState(false);
  const [access, setAccess] = useState<AdminAccess | null>(null);

  useEffect(() => { checkAdminAccess().then(setAccess).catch(() => setAccess({ signedIn: false })); }, []);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const found = validateLogin(email, password);
    setErrors(found); setFormError("");
    if (found.email || found.password) return;
    setLoading(true);
    const { error } = await supabase.auth.signInWithPassword({ email: email.trim(), password });
    if (error) { setLoading(false); setFormError("Anmeldung fehlgeschlagen. Bitte E-Mail und Passwort prüfen."); return; }
    const result = await checkAdminAccess().catch((): AdminAccess => ({ signedIn: true, isAdmin: false }));
    setLoading(false); setPassword(""); setAccess(result);
    if (result.signedIn && result.isAdmin) navigate({ to: "/administrator" });
  };

  const signOut = async () => {
    setLoading(true);
    await supabase.auth.signOut();
    setLoading(false); setAccess({ signedIn: false });
  };

  return <AppShell setup>
    <header className="page-heading"><h1>Anmelden</h1><p>Zugang für bestehende Konten.</p></header>
    <section className="setup-card" style={{ padding: 26, maxWidth: 460, width: "100%" }}>
      {access === null ? <p role="status">Anmeldestatus wird geprüft …</p>
      : access.signedIn ? <div style={{ display: "grid", gap: 14 }}>
          <p role="status">Angemeldet als <strong>{access.isAdmin ? "Administrator" : "Benutzer"}</strong>.</p>
          {access.isAdmin ? <Button variant="gold" asChild><Link to="/administrator">Zur Administrator-Startseite</Link></Button>
            : <p>Für dieses Konto sind keine Administratorrechte freigegeben.</p>}
          <Button type="button" variant="outline" disabled={loading} onClick={signOut}>{loading ? "Wird abgemeldet …" : "Abmelden"}</Button>
        </div>
      : <form onSubmit={submit} noValidate style={{ display: "grid", gap: 14 }}>
          <label style={{ display: "grid", gap: 6 }}>E-Mail
            <input type="email" autoComplete="email" value={email} onChange={e => setEmail(e.target.value)} aria-invalid={!!errors.email} aria-describedby="email-error" style={{ padding: "10px 12px", borderRadius: 8, border: "1px solid var(--border)" }}/>
            {errors.email && <span id="email-error" role="alert" style={{ color: "var(--destructive)" }}>{errors.email}</span>}
          </label>
          <label style={{ display: "grid", gap: 6 }}>Passwort
            <input type="password" autoComplete="current-password" value={password} onChange={e => setPassword(e.target.value)} aria-invalid={!!errors.password} aria-describedby="password-error" style={{ padding: "10px 12px", borderRadius: 8, border: "1px solid var(--border)" }}/>
            {errors.password && <span id="password-error" role="alert" style={{ color: "var(--destructive)" }}>{errors.password}</span>}
          </label>
          {formError && <p role="alert" style={{ color: "var(--destructive)" }}>{formError}</p>}
          <Button type="submit" variant="gold" disabled={loading}>{loading ? "Anmeldung läuft …" : "Anmelden"}</Button>
        </form>}
      <p style={{ marginTop: 16 }}><Link to="/">Zurück zur Startseite</Link></p>
    </section>
  </AppShell>;
}
