import { clearSaveNotice, showSaved } from "@/lib/save-notice";
import { createFileRoute } from "@tanstack/react-router";
import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { AppShell } from "@/components/app-shell";
import { BrandMonogram } from "@/components/brand-logo";
import { Button } from "@/components/ui/button";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import {
  deleteOwnerDeputyAccount,
  fetchAdminRole,
  fetchOwnerDeputies,
  formatDateShortDe,
  revokeOwnerDeputy,
  updateOwnerDeputyAlias,
  validateLoginAlias,
  type DeputyRecord,
  type DeputyStatus,
} from "@/lib/admin-auth";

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

const STATUS_LABELS: Record<DeputyStatus, string> = {
  active: "Aktiv",
  pending: "Eingeladen (ausstehend)",
  revoked: "Widerrufen (ohne Rechte)",
};

function DeputyPage() {
  const qc = useQueryClient();
  const [actionError, setActionError] = useState("");
  const [statusNote, setStatusNote] = useState("");
  const [revokeTarget, setRevokeTarget] = useState<DeputyRecord | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<DeputyRecord | null>(null);
  const [aliasTarget, setAliasTarget] = useState<DeputyRecord | null>(null);
  const [aliasInput, setAliasInput] = useState("");
  const [aliasError, setAliasError] = useState("");

  const role = useQuery({ queryKey: ["tnc-admin-role"], queryFn: () => fetchAdminRole(), retry: false });
  const deputies = useQuery({
    queryKey: ["tnc-deputies"],
    enabled: role.data === "owner",
    retry: false,
    queryFn: () => fetchOwnerDeputies(),
  });

  const revoke = useMutation({
    mutationFn: (userId: string) => revokeOwnerDeputy(userId),
    onSuccess: () => {
      setRevokeTarget(null);
      setActionError("");
      setStatusNote("Die Stellvertretung wurde widerrufen.");
      void qc.invalidateQueries({ queryKey: ["tnc-deputies"] });
    },
    onError: (err) => {
      setRevokeTarget(null);
      setActionError(err instanceof Error ? err.message : "Die Stellvertretung konnte nicht widerrufen werden.");
    },
  });

  const updateAlias = useMutation({
    mutationFn: ({ userId, alias }: { userId: string; alias: string }) => updateOwnerDeputyAlias(userId, alias),
    onSuccess: () => {
      setAliasTarget(null);
      setAliasInput("");
      setAliasError("");
      setActionError("");
      showSaved();
      void qc.invalidateQueries({ queryKey: ["tnc-deputies"] });
    },
    onError: (err) => {
      setAliasError(err instanceof Error ? err.message : "Der Benutzername konnte nicht geändert werden.");
    },
  });

  const removeAccount = useMutation({
    mutationFn: (userId: string) => deleteOwnerDeputyAccount(userId),
    onSuccess: () => {
      setDeleteTarget(null);
      setActionError("");
      setStatusNote("Das Stellvertreterkonto wurde dauerhaft entfernt.");
      void qc.invalidateQueries({ queryKey: ["tnc-deputies"] });
    },
    onError: (err) => {
      setDeleteTarget(null);
      setActionError(err instanceof Error ? err.message : "Das Stellvertreterkonto konnte nicht entfernt werden.");
    },
  });

  const busy = revoke.isPending || updateAlias.isPending || removeAccount.isPending;

  const openAliasDialog = (deputy: DeputyRecord) => {
    setAliasTarget(deputy);
    setAliasInput(deputy.alias ?? "");
    setAliasError("");
    setActionError("");
    setStatusNote("");
  };

  const submitAlias = () => {
    if (!aliasTarget) return;
    clearSaveNotice();
    const err = validateLoginAlias(aliasInput);
    if (err) {
      setAliasError(err);
      return;
    }
    updateAlias.mutate({ userId: aliasTarget.user_id, alias: aliasInput.trim() });
  };

  return <AppShell adminOnlyNav>
    <header className="admin-page-head"><div className="admin-page-title"><BrandMonogram /><h1>Stellvertretung</h1></div></header>
    <section className="admin-companies-section" aria-label="Stellvertretende Administratoren">
      {role.isPending ? <p role="status" className="admin-empty-state">Rolle wird geprüft …</p>
        : role.data !== "owner" ? <p role="alert" className="admin-empty-state">Nur der Hauptadministrator kann die Stellvertretung verwalten.</p>
        : deputies.isPending ? <p role="status" className="admin-empty-state">Wird geladen …</p>
        : deputies.isError ? <p role="alert" className="field-error">{deputies.error.message}</p>
        : deputies.data.length === 0 ? <p role="status" className="admin-empty-state">Keine ausstehende oder aktive Stellvertretung vorhanden.</p>
        : <table className="admin-company-table"><thead><tr><th>Benutzername</th><th>E-Mail</th><th>Status</th><th>Eingeladen</th><th>Aktionen</th></tr></thead><tbody>
          {deputies.data.map((d) => <tr key={d.user_id}>
            <th scope="row">{d.alias ?? "–"}</th>
            <td data-label="E-Mail">{d.email ?? "–"}</td>
            <td data-label="Status">{STATUS_LABELS[d.status]}</td>
            <td data-label="Eingeladen">{formatDateShortDe(d.created_at)}</td>
            <td>
              <div className="flex flex-wrap gap-2">
                {d.status !== "revoked" && (
                  <Button variant="outline" size="sm" disabled={busy} onClick={() => openAliasDialog(d)}>Alias ändern</Button>
                )}
                {d.status !== "revoked" && (
                  <Button variant="outline" size="sm" disabled={busy} onClick={() => { setActionError(""); setStatusNote(""); setRevokeTarget(d); }}>
                    {d.status === "pending" ? "Einladung widerrufen" : "Rechte entziehen"}
                  </Button>
                )}
                <Button variant="destructive" size="sm" disabled={busy} onClick={() => { setActionError(""); setStatusNote(""); setDeleteTarget(d); }}>
                  Konto entfernen
                </Button>
              </div>
            </td>
          </tr>)}
        </tbody></table>}
      {statusNote && <p role="status" className="admin-empty-state">{statusNote}</p>}
      {actionError && <p role="alert" className="field-error">{actionError}</p>}
    </section>

    <AlertDialog open={!!aliasTarget} onOpenChange={(open) => { if (!open && !updateAlias.isPending) setAliasTarget(null); }}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>Benutzernamen ändern</AlertDialogTitle>
          <AlertDialogDescription>
            Neuer Benutzername für {aliasTarget?.email ?? "diese Stellvertretung"} (3–30 Zeichen).
          </AlertDialogDescription>
        </AlertDialogHeader>
        <div className="auth-field">
          <label htmlFor="deputy-alias-input">Benutzername</label>
          <input
            id="deputy-alias-input"
            type="text"
            value={aliasInput}
            onChange={(e) => { setAliasInput(e.target.value); setAliasError(""); }}
            disabled={updateAlias.isPending}
          />
          {aliasError && <span role="alert" className="field-error">{aliasError}</span>}
        </div>
        <AlertDialogFooter>
          <AlertDialogCancel disabled={updateAlias.isPending}>Abbrechen</AlertDialogCancel>
          <Button type="button" disabled={updateAlias.isPending} onClick={submitAlias}>
            {updateAlias.isPending ? "Wird gespeichert …" : "Speichern"}
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>

    <AlertDialog open={!!revokeTarget} onOpenChange={(open) => { if (!open && !revoke.isPending) setRevokeTarget(null); }}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>
            {revokeTarget?.status === "pending" ? "Einladung widerrufen?" : "Stellvertretung widerrufen?"}
          </AlertDialogTitle>
          <AlertDialogDescription>
            {revokeTarget?.status === "pending"
              ? `Die Einladung für ${revokeTarget.alias ?? revokeTarget.email ?? "diese Person"} wird sofort ungültig und kann nicht mehr aktiviert werden.`
              : `Die Administratorrechte für ${revokeTarget?.alias ?? revokeTarget?.email ?? "diese Person"} werden sofort entzogen und leben nicht wieder auf.`}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel disabled={revoke.isPending}>Abbrechen</AlertDialogCancel>
          <AlertDialogAction disabled={revoke.isPending} onClick={(e) => { e.preventDefault(); if (revokeTarget) revoke.mutate(revokeTarget.user_id); }}>
            {revoke.isPending ? "Wird widerrufen …" : revokeTarget?.status === "pending" ? "Einladung widerrufen" : "Rechte entziehen"}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>

    <AlertDialog open={!!deleteTarget} onOpenChange={(open) => { if (!open && !removeAccount.isPending) setDeleteTarget(null); }}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>Stellvertreterkonto dauerhaft entfernen?</AlertDialogTitle>
          <AlertDialogDescription>
            Das Benutzerkonto {deleteTarget?.email ?? ""} ({deleteTarget?.alias ?? "Stellvertretung"}) wird unwiderruflich gelöscht. Einladung, Rechte und Benutzername werden vollständig entfernt. Der Hauptadministrator bleibt unverändert.
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel disabled={removeAccount.isPending}>Abbrechen</AlertDialogCancel>
          <AlertDialogAction disabled={removeAccount.isPending} onClick={(e) => { e.preventDefault(); if (deleteTarget) removeAccount.mutate(deleteTarget.user_id); }}>
            {removeAccount.isPending ? "Wird entfernt …" : "Konto dauerhaft entfernen"}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  </AppShell>;
}
