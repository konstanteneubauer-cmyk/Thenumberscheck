import { CompanySignature } from "@/components/company-signature";
import { SignOutButton } from "@/components/sign-out-button";
import { useQuery } from "@tanstack/react-query";
import { checkAccountAccess } from "@/lib/account-auth";
import { createFileRoute } from "@tanstack/react-router";
import { AppShell } from "@/components/app-shell";

export const Route = createFileRoute("/uebersichten")({
  head: () => ({ meta: [
    { title: "TheNumbersCheck – Standortvergleich" },
    { name: "description", content: "Verbräuche mehrerer Standorte vergleichen." },
    { property: "og:title", content: "TheNumbersCheck – Standortvergleich" },
  ] }),
  component: Standortvergleich,
});

function Standortvergleich() {
  const { data: access } = useQuery({ queryKey: ["tnc-account-navigation"], queryFn: () => checkAccountAccess() });
  const signedIn = access?.kind === "company_member";
  return (
    <AppShell>
      <header className="dashboard-header">
        <div className="page-heading">
        <h1>Standortvergleich</h1>
          {signedIn && <CompanySignature name={access.companyName} />}
        <p>Der Vergleich der Verbrauchswerte Ihrer Standorte ist in Vorbereitung.</p>
        </div>
        {signedIn && <SignOutButton />}
      </header>
    </AppShell>
  );
}
