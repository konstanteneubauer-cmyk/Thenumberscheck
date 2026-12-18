import { SettingsHeader } from "@/components/settings-header";
import { createFileRoute, redirect } from "@tanstack/react-router";
import { CompanyLink as Link, type CompanyScope } from "@/components/admin-company-view";
import { ChartNoAxesColumnIncreasing, MapPin, Pencil, UserRound } from "lucide-react";
import { useState } from "react";
import { AppShell } from "@/components/app-shell";
import { AdminLeaderAlias } from "@/components/admin-leader-alias";
import { useAdminCompanyView } from "@/components/admin-company-view";
import { OwnAliasPanel } from "@/components/own-alias-panel";
import { Button } from "@/components/ui/button";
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
  return <CompanySettings access={access} />;
}

export function CompanySettings({ access }: { access: CompanyScope }) {
  const view = useAdminCompanyView();
  const [aliasOpen, setAliasOpen] = useState(false);
  return (
    <AppShell>
      <SettingsHeader companyName={access.companyName} />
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
        {view ? (
          aliasOpen && <AdminLeaderAlias companyId={view.companyId} />
        ) : (
          <OwnAliasPanel key={access.userId} userId={access.userId} />
        )}
      </div>
    </AppShell>
  );
}
