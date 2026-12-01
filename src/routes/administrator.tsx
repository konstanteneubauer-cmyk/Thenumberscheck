import { createFileRoute, Link, redirect, useNavigate } from "@tanstack/react-router";
import { ShieldCheck, ShieldX } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { AppShell } from "@/components/app-shell";
import { checkAdminAccess } from "@/lib/admin-auth";

export const Route = createFileRoute("/administrator")({
  ssr: false,
  head: () => ({ meta: [{ title: "TheNumbersCheck – Administrator" }, { name: "robots", content: "noindex" }] }),
  beforeLoad: async () => {
    const access = await checkAdminAccess().catch(() => ({ signedIn: true as const, isAdmin: false }));
    if (!access.signedIn) throw redirect({ to: "/anmelden", replace: true });
    return { isAdmin: access.isAdmin };
  },
  component: AdminHome,
});

function AdminHome() {
  const { isAdmin } = Route.useRouteContext();
  const navigate = useNavigate();
  const signOut = async () => { await supabase.auth.signOut(); navigate({ to: "/anmelden", replace: true }); };
  return <AppShell setup>
    {isAdmin ? <>
      <header className="page-heading"><h1>Administrator-Startseite</h1><p>Noch in Entwicklung.</p></header>
      <section className="setup-card" style={{ padding: 26, maxWidth: 620, display: "grid", gap: 12 }}>
        <ShieldCheck aria-hidden="true" size={32}/>
        <p role="status">Angemeldet als <strong>Administrator</strong>. Ihre Rolle wurde serverseitig bestätigt.</p>
        <p className="form-footnote">Dieser Bereich ist noch in Entwicklung. Es werden noch keine Kundendaten angezeigt oder bearbeitet.</p>
        <Button type="button" variant="outline" onClick={signOut}>Abmelden</Button>
      </section>
    </> : <>
      <header className="page-heading"><h1>Keine Berechtigung</h1><p>Dieses Konto hat keinen Zugriff auf den Administratorbereich.</p></header>
      <section className="setup-card" style={{ padding: 26, maxWidth: 620, display: "grid", gap: 12 }}>
        <ShieldX aria-hidden="true" size={32}/>
        <Button type="button" variant="outline" onClick={signOut}>Abmelden</Button>
        <Link to="/">Zurück zur Startseite</Link>
      </section>
    </>}
  </AppShell>;
}
