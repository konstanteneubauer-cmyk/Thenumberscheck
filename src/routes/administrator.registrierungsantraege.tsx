import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { CheckCircle2, LogOut, XCircle } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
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
import { AppShell } from "@/components/app-shell";
import { BrandMonogram } from "@/components/brand-logo";
import {
  ADMIN_PENDING_COUNT_QUERY_KEY,
  decideRegistrationRequest,
  fetchAdminRegistrationRequests,
  formatDateShortDe,
} from "@/lib/admin-auth";
import type { RegistrationRequestRow, RegistrationStatus } from "@/lib/account-auth";

export const Route = createFileRoute("/administrator/registrierungsantraege")({
  ssr: false,
  head: () => ({
    meta: [
      { title: "TheNumbersCheck – Registrierungsanträge" },
      { name: "description", content: "Plattform-Administration zur Prüfung und Freigabe von Registrierungsanträgen." },
      { property: "og:title", content: "TheNumbersCheck – Registrierungsanträge" },
      { property: "og:description", content: "Plattform-Administration zur Prüfung und Freigabe von Registrierungsanträgen." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
      { name: "robots", content: "noindex" },
    ],
  }),
  component: AdminRegistrationRequestsPage,
});

const emptyLabels: Record<RegistrationStatus, string> = {
  pending: "Keine offenen Registrierungsanträge",
  approved: "Keine freigegebenen Registrierungsanträge",
  rejected: "Keine abgelehnten Registrierungsanträge",
};

type PendingDialogState = {
  request: RegistrationRequestRow;
  decision: "approve" | "reject";
} | null;

function AdminRegistrationRequestsPage() {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [requests, setRequests] = useState<RegistrationRequestRow[]>([]);
  const [activeTab, setActiveTab] = useState<RegistrationStatus>("pending");
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [dialog, setDialog] = useState<PendingDialogState>(null);
  const [submitting, setSubmitting] = useState(false);
  const [feedback, setFeedback] = useState("");
  const [actionError, setActionError] = useState("");

  const loadRequests = useCallback(async () => {
    setLoading(true);
    setLoadError("");
    const result = await fetchAdminRegistrationRequests();
    setLoading(false);
    if (result.error) {
      setLoadError(result.error);
      return;
    }
    setRequests(result.data);
    const nextPending = result.data.filter((r) => r.status === "pending").length;
    queryClient.setQueryData(ADMIN_PENDING_COUNT_QUERY_KEY, nextPending);
  }, [queryClient]);

  useEffect(() => {
    void loadRequests();
  }, [loadRequests]);

  const pendingCount = useMemo(() => requests.filter((r) => r.status === "pending").length, [requests]);
  const filteredRequests = useMemo(
    () => requests.filter((r) => r.status === activeTab),
    [requests, activeTab],
  );

  const confirmDecision = async () => {
    if (!dialog || submitting) return;
    const { request, decision } = dialog;
    setSubmitting(true);
    setFeedback("");
    setActionError("");

    const { error } = await decideRegistrationRequest(request.id, decision);
    setSubmitting(false);
    setDialog(null);

    if (error) {
      setActionError(error);
      return;
    }
    setFeedback(
      decision === "approve"
        ? `„${request.company_name}“ wurde freigegeben und als Unternehmen angelegt.`
        : `Der Antrag von „${request.company_name}“ wurde abgelehnt.`,
    );
    await loadRequests();
  };

  const signOut = async () => {
    await queryClient.cancelQueries();
    queryClient.clear();
    await supabase.auth.signOut();
    navigate({ to: "/anmelden", replace: true });
  };

  return (
    <AppShell adminOnlyNav pendingRequestCount={loading && requests.length === 0 ? null : pendingCount}>
      <header className="admin-page-head">
        <div className="admin-page-title">
          <BrandMonogram />
          <h1>Registrierungsanträge</h1>
        </div>
        <Button type="button" variant="outline" onClick={signOut}>
          <LogOut size={16} aria-hidden="true" />
          Abmelden
        </Button>
      </header>

      <section className="admin-requests-card" aria-label="Registrierungsanträge verwalten">
        <div className="admin-tabs" role="tablist" aria-label="Antragsstatus">
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === "pending"}
            className={"admin-tab" + (activeTab === "pending" ? " is-active" : "")}
            onClick={() => setActiveTab("pending")}
          >
            Offen ({pendingCount})
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === "approved"}
            className={"admin-tab" + (activeTab === "approved" ? " is-active" : "")}
            onClick={() => setActiveTab("approved")}
          >
            Freigegeben
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === "rejected"}
            className={"admin-tab" + (activeTab === "rejected" ? " is-active" : "")}
            onClick={() => setActiveTab("rejected")}
          >
            Abgelehnt
          </button>
        </div>

        <div className="admin-tabs-divider" aria-hidden="true" />

        {feedback && <p className="cloud-feedback" role="status">{feedback}</p>}
        {actionError && <p className="field-error" role="alert">{actionError}</p>}
        {loadError && <p className="field-error" role="alert">{loadError}</p>}

        {loading && requests.length === 0 ? (
          <p className="admin-empty-state" role="status">Registrierungsanträge werden geladen …</p>
        ) : filteredRequests.length === 0 ? (
          <p className="admin-empty-state" role="status">{emptyLabels[activeTab]}</p>
        ) : (
          <div className="admin-table" role="table" aria-label="Liste der Registrierungsanträge">
            <div className="admin-table-head" role="row">
              <span role="columnheader">Unternehmen</span>
              <span role="columnheader">E-Mail</span>
              <span role="columnheader">Eingegangen</span>
              <span role="columnheader">{activeTab === "pending" ? "Aktionen" : "Status"}</span>
            </div>
            {filteredRequests.map((req) => (
              <div key={req.id} className="admin-table-row" role="row">
                <div className="admin-cell-company" role="cell">{req.company_name}</div>
                <div className="admin-cell-email" role="cell">{req.email}</div>
                <div className="admin-cell-date" role="cell">{formatDateShortDe(req.created_at)}</div>
                <div className="admin-cell-actions" role="cell">
                  {activeTab === "pending" ? (
                    <>
                      <Button
                        type="button"
                        variant="gold"
                        className="admin-btn-approve"
                        disabled={submitting}
                        onClick={() => setDialog({ request: req, decision: "approve" })}
                      >
                        Freigeben
                      </Button>
                      <Button
                        type="button"
                        variant="outline"
                        className="admin-btn-reject"
                        disabled={submitting}
                        onClick={() => setDialog({ request: req, decision: "reject" })}
                      >
                        Ablehnen
                      </Button>
                    </>
                  ) : (
                    <span className={"status-pill " + (req.status === "approved" ? "success" : "danger")}>
                      {req.status === "approved" ? (
                        <CheckCircle2 size={15} aria-hidden="true" />
                      ) : (
                        <XCircle size={15} aria-hidden="true" />
                      )}
                      {req.status === "approved" ? "Freigegeben" : "Abgelehnt"}
                      {req.reviewed_at ? ` · ${formatDateShortDe(req.reviewed_at)}` : ""}
                    </span>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      <AlertDialog open={dialog !== null} onOpenChange={(open) => { if (!open && !submitting) setDialog(null); }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {dialog?.decision === "approve"
                ? "Registrierungsantrag freigeben?"
                : "Registrierungsantrag ablehnen?"}
            </AlertDialogTitle>
            <AlertDialogDescription asChild>
              <div className="admin-dialog-details">
                <p>
                  {dialog?.decision === "approve"
                    ? "Das Unternehmen wird angelegt und das Konto als Unternehmensleitung freigeschaltet."
                    : "Der Antrag wird abgelehnt. Das Konto erhält keinen Zugang zu einem Unternehmen."}
                </p>
                {dialog && (
                  <dl className="admin-dialog-summary">
                    <div>
                      <dt>Unternehmen</dt>
                      <dd>{dialog.request.company_name}</dd>
                    </div>
                    <div>
                      <dt>E-Mail</dt>
                      <dd>{dialog.request.email}</dd>
                    </div>
                  </dl>
                )}
              </div>
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={submitting}>Abbrechen</AlertDialogCancel>
            <AlertDialogAction
              disabled={submitting}
              className={dialog?.decision === "approve" ? "button-gold" : "admin-btn-reject"}
              onClick={(e) => {
                e.preventDefault();
                void confirmDecision();
              }}
            >
              {submitting
                ? "Wird verarbeitet …"
                : dialog?.decision === "approve"
                  ? "Freigeben"
                  : "Ablehnen"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </AppShell>
  );
}