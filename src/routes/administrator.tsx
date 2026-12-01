import { createFileRoute, Link, redirect, useNavigate } from "@tanstack/react-router";
import { useCallback, useEffect, useState } from "react";
import { CheckCircle2, Clock3, LogOut, RefreshCw, ShieldCheck, ShieldX, XCircle } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { AppShell } from "@/components/app-shell";
import { checkAdminAccess } from "@/lib/admin-auth";
import { formatDateDe, type RegistrationRequestRow } from "@/lib/account-auth";

export const Route = createFileRoute("/administrator")({
  ssr: false,
  head: () => ({ meta: [{ title: "TheNumbersCheck – Administrator" }, { name: "robots", content: "noindex" }] }),
  beforeLoad: async () => {
    const access = await checkAdminAccess().catch(() => ({ signedIn: true as const, isAdmin: false }));
    if (!access.signedIn) throw redirect({ to: "/anmelden", replace: true });
    return { isAdmin: access.isAdmin };
  },
  component: AdminHome,
});

const statusLabels: Record<RegistrationRequestRow["status"], string> = {
  pending: "Offen",
  approved: "Freigegeben",
  rejected: "Abgelehnt",
};

function AdminHome() {
  const { isAdmin } = Route.useRouteContext();
  const navigate = useNavigate();
  const [requests, setRequests] = useState<RegistrationRequestRow[]>([]);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState("");
  const [busyId, setBusyId] = useState<string | null>(null);
  const [actionMessage, setActionMessage] = useState("");
  const [actionError, setActionError] = useState("");

  const loadRequests = useCallback(async () => {
    if (!isAdmin) return;
    setLoading(true);
    setLoadError("");
    const { data, error } = await supabase
      .from("registration_requests")
      .select("id, user_id, company_name, email, status, company_id, created_at, reviewed_at")
      .order("created_at", { ascending: false });
    setLoading(false);
    if (error) {
      setLoadError("Die Registrierungsanträge konnten nicht geladen werden.");
      return;
    }
    setRequests((data ?? []) as RegistrationRequestRow[]);
  }, [isAdmin]);

  useEffect(() => {
    void loadRequests();
  }, [loadRequests]);

  const handleDecision = async (req: RegistrationRequestRow, decision: "approve" | "reject") => {
    if (busyId) return;
    setBusyId(req.id);
    setActionMessage("");
    setActionError("");

    const { error } =
      decision === "approve"
        ? await supabase.rpc("tnc_approve_registration_request", { p_request_id: req.id })
        : await supabase.rpc("tnc_reject_registration_request", { p_request_id: req.id });

    setBusyId(null);
    if (error) {
      setActionError(error.message || "Die Aktion konnte nicht ausgeführt werden.");
      return;
    }
    setActionMessage(
      decision === "approve"
        ? `„${req.company_name}“ wurde freigegeben und als Unternehmen angelegt.`
        : `Der Antrag von „${req.company_name}“ wurde abgelehnt.`,
    );
    await loadRequests();
  };

  const signOut = async () => { await supabase.auth.signOut(); navigate({ to: "/anmelden", replace: true }); };
  return <AppShell setup>
    {isAdmin ? <>
      <header className="dashboard-header">
        <div className="page-heading">
          <h1>Administrator-Startseite</h1>
          <p>Freigabe neuer Unternehmensregistrierungen</p>
        </div>
        <Button type="button" variant="outline" onClick={signOut}>
          <LogOut size={16} aria-hidden="true" />
          Abmelden
        </Button>
      </header>

      <section className="setup-card admin-status-bar">
        <ShieldCheck aria-hidden="true" size={24} />
        <p role="status">Angemeldet als <strong>Administrator</strong>. Ihre Rolle wurde serverseitig bestätigt.</p>
      </section>

      <section className="setup-card admin-requests-section" aria-labelledby="admin-requests-heading">
        <div className="admin-requests-head">
          <div>
            <h2 id="admin-requests-heading">Registrierungsanträge</h2>
            <p>Prüfen Sie neue Unternehmensanträge und geben Sie diese gezielt frei oder lehnen Sie sie ab.</p>
          </div>
          <Button type="button" variant="outline" size="sm" disabled={loading} onClick={() => void loadRequests()}>
            <RefreshCw size={15} aria-hidden="true" />
            Aktualisieren
          </Button>
        </div>

        {actionMessage && <p className="cloud-feedback" role="status">{actionMessage}</p>}
        {actionError && <p className="field-error" role="alert">{actionError}</p>}
        {loadError && <p className="field-error" role="alert">{loadError}</p>}

        {loading && requests.length === 0 ? (
          <p className="loading-note" role="status">Registrierungsanträge werden geladen …</p>
        ) : requests.length === 0 ? (
          <p className="form-footnote">Aktuell liegen keine Registrierungsanträge vor.</p>
        ) : (
          <div className="admin-requests-list">
            {requests.map((req) => (
              <article key={req.id} className="admin-request-item">
                <div className="admin-request-info">
                  <div className="admin-request-title">
                    <h3>{req.company_name}</h3>
                    <span className={"status-pill " + (req.status === "approved" ? "success" : req.status === "rejected" ? "danger" : "pending")}>
                      {req.status === "approved" ? <CheckCircle2 size={14} aria-hidden="true" /> : req.status === "rejected" ? <XCircle size={14} aria-hidden="true" /> : <Clock3 size={14} aria-hidden="true" />}
                      {statusLabels[req.status]}
                    </span>
                  </div>
                  <p className="admin-request-meta">
                    <span>E-Mail: <strong>{req.email}</strong></span>
                    <span>Antragsdatum: <strong>{formatDateDe(req.created_at)}</strong></span>
                  </p>
                </div>
                {req.status === "pending" && (
                  <div className="admin-request-actions">
                    <Button
                      type="button"
                      variant="gold"
                      size="sm"
                      disabled={busyId !== null}
                      onClick={() => void handleDecision(req, "approve")}
                    >
                      {busyId === req.id ? "Wird verarbeitet …" : "Freigeben"}
                    </Button>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      disabled={busyId !== null}
                      onClick={() => void handleDecision(req, "reject")}
                    >
                      Ablehnen
                    </Button>
                  </div>
                )}
              </article>
            ))}
          </div>
        )}
      </section>
    </> : <>
      <header className="page-heading"><h1>Keine Berechtigung</h1><p>Dieses Konto hat keinen Zugriff auf den Administratorbereich.</p></header>
      <section className="setup-card" style={{ padding: 26, maxWidth: 620, display: "grid", gap: 12 }}>
        <ShieldX aria-hidden="true" size={32}/>
        <Button type="button" variant="outline" onClick={signOut}>Abmelden</Button>
        <Link to="/">Zurück zur Startseite</Link>
      </section>
    </>}
  </AppShell>;
}
