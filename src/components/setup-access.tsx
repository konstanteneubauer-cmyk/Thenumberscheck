import { AppShell } from "@/components/app-shell";
import { SignOutButton } from "@/components/sign-out-button";
import { Button } from "@/components/ui/button";

export function SetupLoadFailure({ retry }: { retry: () => void }) {
  return (
    <AppShell>
      <section className="setup-card dashboard-empty" role="alert">
        <h2>Unternehmensdaten konnten nicht geladen werden</h2>
        <p>Bitte prüfen Sie Ihre Verbindung und versuchen Sie es erneut.</p>
        <div className="setup-top-actions">
          <Button type="button" variant="gold" onClick={retry}>
            Erneut versuchen
          </Button>
          <SignOutButton />
        </div>
      </section>
    </AppShell>
  );
}
