import { createFileRoute } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { AppShell } from "@/components/app-shell";
import { BrandMonogram } from "@/components/brand-logo";
import { Button } from "@/components/ui/button";
import { supabase } from "@/integrations/supabase/client";
import { fetchAdminRole } from "@/lib/admin-auth";

export const Route = createFileRoute("/administrator/stellvertretung")({
  ssr: false,
  head: () => ({ meta: [
    { title: "TheNumbersCheck – Stellvertretung" },
    { name: "description", content: "Stellvertretende Administratoren verwalten." },
    { property: "og:title", content: "TheNumbersCheck – Stellvertretung" },
    { property: "og:description", content: "Geschützte Verwaltung der Stellvertretung." },
    { property: "og:type", content: "website" },
    { name: "twitter:card", content: "summary" },
    { name: "robots", content: "noindex" },
  ] }),
  component: DeputyPage,
});

type Deputy = { user_id: string; alias: string | null; created_at: string };

function DeputyPage() {
  const qc = useQueryClient();
  const role = useQuery({ queryKey: ["tnc-admin-role"], queryFn: () => fetchAdminRole(), retry: false });
  const deputies = useQuery({
    queryKey: ["tnc-deputies"],
    enabled: role.data === "owner",
    retry: false,
    queryFn: async () => {
      const { data, error } = await supabase.rpc("tnc_owner_list_deputies" as never);
      if (error) throw new Error("Die Stellvertretung konnte nicht geladen werden.");
      return (data ?? []) as Deputy[];
    },
  });
  const revoke = useMutation({
    mutationFn: async (userId: string) => {
      const { error } = await supabase.rpc("tnc_owner_revoke_deputy" as never, { p_user_id: userId } as never);
      if (error) throw new Error("Die Rechte konnten nicht entzogen werden.");
    },
    onSuccess: () => void qc.invalidateQueries({ queryKey: ["tnc-deputies"] }),
  });

  return <AppShell adminOnlyNav>
    <header className="admin-page-head"><div className="admin-page-title"><BrandMonogram /><h1>Stellvertretung</h1></div></header>
    <section className="admin-companies-section" aria-label="Stellvertretende Administratoren">
      {role.isPending ? <p role="status" className="admin-empty-state">Rolle wird geprüft …</p>
        : role.data !== "owner" ? <p role="alert" className="admin-empty-state">Nur der Hauptadministrator kann die Stellvertretung verwalten.</p>
        : deputies.isPending ? <p role="status" className="admin-empty-state">Wird geladen …</p>
        : deputies.isError ? <p role="alert" className="field-error">{deputies.error.message}</p>
        : deputies.data.length === 0 ? <p role="status" className="admin-empty-state">Noch keine aktive Stellvertretung. Eine Einladung wird erst nach bestätigter E-Mail-Adresse aktiv.</p>
        : <table className="admin-company-table"><thead><tr><th>Benutzername</th><th>Seit</th><th>Aktion</th></tr></thead><tbody>
          {deputies.data.map(d => <tr key={d.user_id}><th scope="row">{d.alias ?? "Stellvertretung"}</th><td data-label="Seit">{new Date(d.created_at).toLocaleDateString("de-DE")}</td><td>
            <Button variant="outline" disabled={revoke.isPending} onClick={() => { if (window.confirm("Administratorrechte sofort entziehen?")) revoke.mutate(d.user_id); }}>Rechte entziehen</Button>
          </td></tr>)}
        </tbody></table>}
      {revoke.isError && <p role="alert" className="field-error">{revoke.error.message}</p>}
    </section>
  </AppShell>;
}
