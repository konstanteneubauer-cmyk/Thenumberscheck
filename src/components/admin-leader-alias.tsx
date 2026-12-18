import { useQuery } from "@tanstack/react-query";
import { loadAdminTeam } from "@/lib/team-access";
import { useAdminCompanyView } from "./admin-company-view";
import { Button } from "./ui/button";

export function AdminLeaderAlias({ companyId }: { companyId: string }) {
  const view = useAdminCompanyView();
  const query = useQuery({
    queryKey: ["tnc-admin-leader-alias", view?.userId, companyId],
    queryFn: async () => (await loadAdminTeam(companyId)).leader_alias,
    enabled: view?.companyId === companyId,
    retry: false,
    gcTime: 0,
  });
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
              value={query.data ?? ""}
              placeholder="Nicht festgelegt"
              readOnly
            />
          </div>
        </div>
      )}
    </section>
  );
}
