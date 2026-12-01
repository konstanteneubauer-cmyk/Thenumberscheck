import { createFileRoute, Link, Outlet, redirect, useNavigate } from "@tanstack/react-router";
import { useQueryClient } from "@tanstack/react-query";
import { ShieldX } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { AppShell } from "@/components/app-shell";
import { checkAdminAccess } from "@/lib/admin-auth";

export const Route = createFileRoute("/administrator")({
  ssr: false,
  head: () => ({
    meta: [
      { title: "TheNumbersCheck – Administrator" },
      { name: "description", content: "Geschützter Administratorbereich von TheNumbersCheck." },
      { property: "og:title", content: "TheNumbersCheck – Administrator" },
      { property: "og:description", content: "Zugang für bestätigte Plattformadministratoren." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
      { name: "robots", content: "noindex" },
    ],
  }),
  beforeLoad: async () => {
    const access = await checkAdminAccess().catch(() => ({ signedIn: true as const, isAdmin: false }));
    if (!access.signedIn) throw redirect({ to: "/anmelden", replace: true });
    return { isAdmin: access.isAdmin };
  },
  pendingComponent: AdminCheckingView,
  component: AdminLayout,
});

function AdminCheckingView() {
  return (
    <AppShell setup>
      <p role="status" className="loading-note">Berechtigung wird geprüft …</p>
    </AppShell>
  );
}

function AdminLayout() {
  const { isAdmin } = Route.useRouteContext();
  const navigate = useNavigate();
  const queryClient = useQueryClient();

  if (isAdmin) return <Outlet />;

  const signOut = async () => {
    await queryClient.cancelQueries();
    queryClient.clear();
    await supabase.auth.signOut();
    navigate({ to: "/anmelden", replace: true });
  };

  return (
    <AppShell setup>
      <header className="page-heading">
        <h1>Keine Berechtigung</h1>
        <p>Dieses Konto hat keinen Zugriff auf den Administratorbereich.</p>
      </header>
      <section className="setup-card admin-denied-card">
        <ShieldX aria-hidden="true" size={32} />
        <div className="auth-status-actions">
          <Button type="button" variant="outline" onClick={signOut}>Abmelden</Button>
          <Button variant="branch" asChild><Link to="/">Zurück zur Startseite</Link></Button>
        </div>
      </section>
    </AppShell>
  );
}
