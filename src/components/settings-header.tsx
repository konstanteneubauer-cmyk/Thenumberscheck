import { CompanyLink as Link } from "./admin-company-view";
import { ArrowLeft } from "lucide-react";
import { CompanySignature } from "./company-signature";
import { SignOutButton } from "./sign-out-button";
import { Button } from "./ui/button";

export function SettingsHeader({ companyName, page }: { companyName: string; page?: string }) {
  return (
    <header className="dashboard-header flex-wrap">
      <div className="page-heading min-w-0 max-w-full">
        <h1>{page ?? "Einstellungen"}</h1>
        <CompanySignature name={companyName} />
      </div>
      <div className="header-actions ml-auto max-w-full flex-wrap justify-end">
        {page && (
          <Button variant="gold" className="max-w-full whitespace-normal" asChild>
            <Link to="/einstellungen">
              <ArrowLeft aria-hidden="true" />
              Zurück zu den Einstellungen
            </Link>
          </Button>
        )}
        <SignOutButton />
      </div>
    </header>
  );
}
