import { createFileRoute, Link, redirect, useNavigate } from "@tanstack/react-router";
import { useQueryClient } from "@tanstack/react-query";
import { ChartNoAxesColumnIncreasing, LogOut, MapPin, Pencil, UserRound } from "lucide-react";
import { useState } from "react";
import { AppShell } from "@/components/app-shell";
import { OwnAliasPanel } from "@/components/own-alias-panel";
import { Button } from "@/components/ui/button";
import { supabase } from "@/integrations/supabase/client";
import { checkAccountAccess } from "@/lib/account-auth";

export const Route = createFileRoute("/einstellungen")({
  ssr: false,
  head: () => ({ meta: [{ title: "Einstellungen · TheNumbersCheck" }, { name: "robots", content: "noindex" }] }),
  beforeLoad: async () => {
    const access = await checkAccountAccess();
    if (access.kind === "admin") throw redirect({ to: "/administrator/registrierungsantraege", replace: true });
    if (access.kind !== "company_member") throw redirect({ to: "/anmelden", replace: true });
    if (access.role !== "leitung") throw redirect({ to: "/ablesung", replace: true });
    return { access };
  },
  component: SettingsPage,
});

function SettingsPage() {
  const { access } = Route.useRouteContext();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [aliasOpen, setAliasOpen] = useState(false);
  const [signingOut, setSigningOut] = useState(false);
  const [signOutError, setSignOutError] = useState("");

  async function signOut() {
    setSigningOut(true);
    setSignOutError("");
    try {
      const { error } = await supabase.auth.signOut();
      if (error) throw error;
      queryClient.clear();
      await navigate({ to: "/anmelden", replace: true });
    } catch {
      setSignOutError("Abmelden fehlgeschlagen. Bitte versuchen Sie es erneut.");
    } finally {
      setSigningOut(false);
    }
  }

  return (
    <AppShell>
      <header className="dashboard-header">
        <div className="page-heading">
          <h1>Einstellungen</h1>
          <p>{access.companyName} · Unternehmensleitung</p>
        </div>
        <div className="header-actions flex-wrap">
          <Button type="button" variant="gold" disabled={signingOut} onClick={signOut}>
            <LogOut aria-hidden="true" /> Abmelden
          </Button>
        </div>
      </header>
      {signOutError && <p role="alert" className="field-error">{signOutError}</p>}
      <section className="setup-card w-full" style={{ maxWidth: 608, marginLeft: 0 }} aria-labelledby="company-settings-title">
        <h2 id="company-settings-title" className="font-heading text-xl font-bold">Unternehmensverwaltung</h2>
        <div className="mt-4 grid gap-2">
          <Button variant="gold" className="min-h-11 justify-start" asChild>
            <Link to="/kennzahlen"><ChartNoAxesColumnIncreasing aria-hidden="true" /> Kennzahlen festlegen</Link>
          </Button>
          <Button variant="gold" className="min-h-11 justify-start" asChild>
            <Link to="/filialen"><MapPin aria-hidden="true" /> Standorte verwalten</Link>
          </Button>
          <Button variant="gold" className="min-h-11 justify-start" asChild>
            <Link to="/einrichtung"><Pencil aria-hidden="true" /> Unternehmen bearbeiten</Link>
          </Button>
          <Button type="button" variant="gold" className="min-h-11 justify-start"
            aria-expanded={aliasOpen} aria-controls="personal-username-editor"
            onClick={() => setAliasOpen(open => !open)}>
            <UserRound aria-hidden="true" /> Persönlicher Benutzername
          </Button>
        </div>
      </section>
      <div id="personal-username-editor" hidden={!aliasOpen}>
        <OwnAliasPanel key={access.userId} userId={access.userId} />
      </div>
    </AppShell>
  );
}
