import { useQuery } from "@tanstack/react-query";
import { loadAdminTeam } from "@/lib/team-access";
import { useAdminCompanyView } from "./admin-company-view";
import { Button } from "./ui/button";

// Keep the checked roster and its leader alias in a single company-scoped
// query so that a refresh updates both views without duplicating requests.
export function useAdminTeam(companyId: string) {
  const view = useAdminCompanyView();
  return useQuery({
    queryKey: ["tnc-admin-team", view?.userId, companyId],
    queryFn: () => loadAdminTeam(companyId),
    enabled: view?.companyId === companyId,
    retry: false,
    gcTime: 0,
    refetchInterval: 15_000,
  });
}

export function AdminLeaderAlias({ companyId }: { companyId: string }) {
  const view = useAdminCompanyView();
  const query = useAdminTeam(companyId);
  if (!view || view.companyId !== companyId) return null;
  return (
    <section className="setup-card settings-alias-card" aria-labelledby="admin-alias-title">
      <header>
        <h2 id="admin-alias-title">Persönlicher Benutzername</h2>
        <p>Nur die Unternehmensleitung kann ihren Benutzernamen ändern.</p>
      </header>
      {query.isError ? (
        <>
          <p role="alert" className="field-error">
            Der Benutzername konnte nicht geladen werden.
          </p>
          <Button type="button" variant="outline" onClick={() => void query.refetch()}>
            Erneut versuchen
          </Button>
        </>
      ) : query.isPending ? (
        <p role="status" className="loading-note">
          Benutzername wird geladen …
        </p>
      ) : (
        <div className="own-alias-form">
          <div className="auth-field">
            <label htmlFor="admin-alias-input">Benutzername</label>
            <input
              id="admin-alias-input"
              value={query.data.leader_alias ?? ""}
              placeholder="Nicht festgelegt"
              readOnly
            />
          </div>
        </div>
      )}
    </section>
  );
}
