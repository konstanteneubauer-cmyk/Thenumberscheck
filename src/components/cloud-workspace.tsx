import { setupRows } from "@/lib/company-rows";
import { clearSaveNotice, showSaved } from "@/lib/save-notice";
import { useEffect, useState, type FormEvent, type ReactNode } from "react";
import { Building2, Clock3, LogOut, MapPin, Plus, ShieldX, Store } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { formatDateDe, validateBranchInput, type AccountAccess } from "@/lib/account-auth";

export type CloudBranch = {
  id: string;
  company_id: string;
  name: string;
  city: string | null;
  area_sqm: number | null;
  created_at: string | null;
};

export function AccessStatusCard({
  access,
  onSignOut,
  signingOut = false,
  children,
}: {
  access: Extract<AccountAccess, { kind: "pending" | "rejected" | "no_access" }>;
  onSignOut: () => void;
  signingOut?: boolean;
  children?: ReactNode;
}) {
  const isPending = access.kind === "pending";
  const isRejected = access.kind === "rejected";

  return (
    <section className="setup-card auth-status-card" role="status">
      <div className={"auth-status-icon " + (isPending ? "is-pending" : "is-rejected")}>
        {isPending ? <Clock3 size={28} aria-hidden="true" /> : <ShieldX size={28} aria-hidden="true" />}
      </div>
      <h1>
        {isPending
          ? "Wartet auf Freigabe"
          : isRejected
            ? "Antrag abgelehnt"
            : "Kein Zugang freigeschaltet"}
      </h1>
      {isPending && (
        <>
          <p>
            Ihr Registrierungsantrag für <strong>{access.companyName}</strong> ist eingegangen und wird
            derzeit durch TheNumbersCheck geprüft.
          </p>
          <p className="form-footnote">
            Status: <strong>Wartet auf Freigabe</strong>
            {access.createdAt ? ` · Eingereicht am ${formatDateDe(access.createdAt)}` : ""}
          </p>
          <p className="form-footnote">
            Bis zur Freigabe sind Unternehmensdaten, Dashboard und Standortverwaltung gesperrt.
          </p>
        </>
      )}
      {isRejected && (
        <>
          <p>
            Ihr Registrierungsantrag für <strong>{access.companyName}</strong> wurde von TheNumbersCheck
            abgelehnt.
          </p>
          <p className="form-footnote">
            Status: <strong>Abgelehnt</strong>
            {access.reviewedAt ? ` · Geprüft am ${formatDateDe(access.reviewedAt)}` : ""}
          </p>
          <p className="form-footnote">
            Mit diesem Konto besteht kein Zugriff auf Unternehmensdaten, Dashboard oder Standortverwaltung.
          </p>
        </>
      )}
      {access.kind === "no_access" && (
        <p>
          Für dieses Konto liegt weder eine Unternehmensfreigabe noch eine Standortzuordnung vor.
        </p>
      )}
      {children}
      <div className="auth-status-actions">
        <Button type="button" variant="outline" disabled={signingOut} onClick={onSignOut}>
          <LogOut size={16} aria-hidden="true" />
          {signingOut ? "Wird abgemeldet …" : "Abmelden"}
        </Button>
      </div>
    </section>
  );
}

export function CompanyBranchesView({
  access,
  onSignOut,
  onBranchesLoaded,
  compactHeader = false,
}: {
  access: Extract<AccountAccess, { kind: "company_member" }>;
  onSignOut?: () => void;
  onBranchesLoaded?: (branches: CloudBranch[]) => void;
  compactHeader?: boolean;
}) {
  const [branches, setBranches] = useState<CloudBranch[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [name, setName] = useState("");
  const [city, setCity] = useState("");
  const [area, setArea] = useState("");
  const [fieldErrors, setFieldErrors] = useState<{ name?: string; city?: string; area?: string }>({});
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState("");

  const isManager = access.role === "leitung";

  useEffect(() => {
    let active = true;
    setLoading(true);
    setLoadError("");
    setBranches([]);
    const failure = "Die Standorte konnten nicht geladen werden.";
    setupRows<CloudBranch>(
      (start, end) =>
        supabase
          .from("branches")
          .select("id, company_id, name, city, area_sqm, created_at")
          .eq("company_id", access.companyId)
          .order("name")
          .order("id")
          .range(start, end),
      failure,
    ).then(
      (rows) => {
        if (!active) return;
        setLoading(false);
        setBranches(rows);
        onBranchesLoaded?.(rows);
      },
      () => {
        if (!active) return;
        setLoading(false);
        setLoadError(failure);
      },
    );
    return () => {
      active = false;
    };
  }, [access.companyId, onBranchesLoaded]);

  async function handleAddBranch(event: FormEvent) {
    event.preventDefault();
    if (!isManager || saving || loading || loadError) return;
    const checked = validateBranchInput(name, city, area);
    const errs: { name?: string; city?: string; area?: string } = {};
    if (checked.name) errs.name = checked.name;
    if (checked.city) errs.city = checked.city;
    if (checked.area) errs.area = checked.area;
    setFieldErrors(errs);
    clearSaveNotice();
    setSaveError("");
    if (errs.name || errs.city || errs.area) return;

    setSaving(true);
    const { data, error } = await supabase
      .from("branches")
      .insert({
        company_id: access.companyId,
        name: name.trim(),
        city: city.trim() || null,
        area_sqm: checked.areaValue,
      })
      .select("id, company_id, name, city, area_sqm, created_at")
      .single();
    setSaving(false);

    if (error || !data) {
      setSaveError("Der Standort konnte nicht gespeichert werden. Bitte Eingaben prüfen.");
      return;
    }
    const nextBranches = [...branches, data as CloudBranch].sort((a, b) => a.name.localeCompare(b.name, "de"));
    setBranches(nextBranches);
    onBranchesLoaded?.(nextBranches);
    setName("");
    setCity("");
    setArea("");
    showSaved();
  }

  return (
    <div className="cloud-workspace">
      {!compactHeader && (
        <header className="dashboard-header">
          <div className="page-heading">
            <h1>{isManager ? "Ihre Standorte" : "Ihr zugewiesener Standort"}</h1>
            <p>
              <Building2 size={15} aria-hidden="true" style={{ display: "inline", verticalAlign: "-2px", marginRight: 6 }} />
              {access.companyName} · {isManager ? "Unternehmensleitung" : "Standortzugang"}
            </p>
          </div>
          {onSignOut && (
            <Button type="button" variant="outline" onClick={onSignOut}>
              <LogOut size={16} aria-hidden="true" />
              Abmelden
            </Button>
          )}
        </header>
      )}

      <section className="branch-section">
        <div className="section-heading">
          <h2>{isManager ? "Gespeicherte Standorte" : "Zugewiesene Standorte"}</h2>
          {!loading && !loadError && (
            <span>
              {branches.length} {branches.length === 1 ? "Standort" : "Standorte"}
            </span>
          )}
        </div>

        {loading ? (
          <p className="loading-note" role="status">Standorte werden geladen …</p>
        ) : loadError ? (
          <p className="field-error" role="alert">{loadError}</p>
        ) : branches.length === 0 ? (
          <div className="setup-card cloud-empty">
            <Store size={26} aria-hidden="true" />
            <p>
              {isManager
                ? "Sie haben noch keinen Standort angelegt. Erfassen Sie unten Ihren ersten Standort."
                : "Ihrem Konto ist aktuell noch kein Standort zugewiesen."}
            </p>
          </div>
        ) : (
          <div className="branch-list">
            {branches.map((branch) => (
              <article key={branch.id} className="branch-card">
                <div className="branch-main">
                  <div className="branch-identity">
                    <span className="branch-placeholder" aria-hidden="true"><Store size={26} /></span>
                    <div>
                      <h3>{branch.name}</h3>
                      <p>
                        <MapPin size={14} aria-hidden="true" />
                        {branch.city || "Ort nicht hinterlegt"}
                        {branch.area_sqm != null ? ` · ${Number(branch.area_sqm).toLocaleString("de-DE")} m²` : ""}
                      </p>
                    </div>
                  </div>
                </div>
              </article>
            ))}
          </div>
        )}
      </section>

      {isManager && (
        <section className="setup-card cloud-branch-form-card">
          <h2><Plus size={18} aria-hidden="true" /> Neuen Standort anlegen</h2>
          <form onSubmit={handleAddBranch} noValidate className="setup-grid cloud-branch-form">
            <div className="setup-field">
              <label htmlFor="cloud-branch-name">Standortname <span className="required">*</span></label>
              <input
                id="cloud-branch-name"
                value={name}
                maxLength={80}
                placeholder="z. B. Standort Innenstadt"
                aria-invalid={!!fieldErrors.name}
                onChange={(e) => { setName(e.target.value); setFieldErrors(({ name: _, ...rest }) => rest); }}
              />
              {fieldErrors.name && <p className="field-error" role="alert">{fieldErrors.name}</p>}
            </div>
            <div className="setup-field">
              <label htmlFor="cloud-branch-city">Ort</label>
              <input
                id="cloud-branch-city"
                value={city}
                maxLength={80}
                placeholder="z. B. Magdeburg"
                aria-invalid={!!fieldErrors.city}
                onChange={(e) => { setCity(e.target.value); setFieldErrors(({ city: _, ...rest }) => rest); }}
              />
              {fieldErrors.city && <p className="field-error" role="alert">{fieldErrors.city}</p>}
            </div>
            <div className="setup-field">
              <label htmlFor="cloud-branch-area">Fläche in m²</label>
              <input
                id="cloud-branch-area"
                inputMode="decimal"
                value={area}
                placeholder="z. B. 450"
                aria-invalid={!!fieldErrors.area}
                onChange={(e) => { setArea(e.target.value); setFieldErrors(({ area: _, ...rest }) => rest); }}
              />
              {fieldErrors.area && <p className="field-error" role="alert">{fieldErrors.area}</p>}
            </div>
            <div className="cloud-branch-submit">
              <Button type="submit" variant="gold" disabled={saving || loading || !!loadError}>
                <Plus size={16} aria-hidden="true" />
                {saving ? "Wird gespeichert …" : "Standort anlegen"}
              </Button>
            </div>
          </form>
          {saveError && <p className="field-error" role="alert">{saveError}</p>}
        </section>
      )}
    </div>
  );
}