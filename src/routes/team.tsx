import { teamLocation } from "@/lib/postal-codes";
import { CompanySignature } from "@/components/company-signature";
import { SignOutButton } from "@/components/sign-out-button";
import { BranchSelect } from "@/components/branch-select";
import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import {
  Check,
  Copy,
  KeyRound,
  Pencil,
  ChevronRight,
  LockKeyhole,
  ArrowRight,
  QrCode,
  ShieldX,
  Trash2,
  X,
  UserPlus,
  UserRound,
  Users,
  UsersRound,
} from "lucide-react";
import { personalAlias } from "@/lib/personal-alias";
import { AppShell } from "@/components/app-shell";
import { ReaderNameEditor } from "@/components/reader-name-editor";
import { StaffSection } from "@/components/jobs/staff";
import { useAdminTeam } from "@/components/admin-leader-alias";
import { CompanyLink, useAdminCompanyView } from "@/components/admin-company-view";
import { AccessStatusCard } from "@/components/cloud-workspace";
import { ReaderLoginQr } from "@/components/reader-login-qr";
import { ReaderLoginShare } from "@/components/reader-login-share";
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
import { supabase } from "@/integrations/supabase/client";
import { fetchOwnLoginAlias } from "@/lib/admin-auth";
import { checkAccountAccess, type AccountAccess } from "@/lib/account-auth";
import {
  createReaderAccess,
  deleteReaderAccess,
  loadTeamWorkspace,
  readerStatus,
  readerName,
  resetReaderPassword,
  suggestReaderAlias,
  type TeamReader,
  type TeamWorkspace,
} from "@/lib/team-access";

export const Route = createFileRoute("/team")({
  ssr: false,
  head: () => ({
    meta: [
      { title: "TheNumbersCheck – Team" },
      {
        name: "description",
        content: "Persönliche Ablesezugänge für die eigenen Standorte verwalten.",
      },
      { property: "og:title", content: "TheNumbersCheck – Team" },
      { property: "og:description", content: "Ablesezugänge für die eigenen Standorte verwalten." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
      { name: "robots", content: "noindex" },
    ],
  }),
  component: TeamPage,
});

type StartCredentials = { title: string; alias: string; branchName: string; password: string } | null;

const teamCollator = new Intl.Collator("de", { sensitivity: "base", numeric: true });

function compareReaders(left: TeamReader, right: TeamReader) {
  const leftName = readerName(left);
  const rightName = readerName(right);
  return teamCollator.compare(left.branch_name, right.branch_name)
    || left.branch_id.localeCompare(right.branch_id)
    || teamCollator.compare(leftName.split(/\s+/).pop() ?? "", rightName.split(/\s+/).pop() ?? "")
    || teamCollator.compare(leftName, rightName)
    || left.user_id.localeCompare(right.user_id);
}

// Keep asynchronous copy feedback local to this one-time dialog.
function StartPassword({ password }: { password: string }) {
  const [state, setState] = useState<"idle" | "copying" | "copied" | "manual">("idle");
  const copied = state === "copied";
  const copy = async () => {
    setState("copying");
    try {
      await navigator.clipboard.writeText(password);
      setState("copied");
    } catch {
      setState("manual");
    }
  };
  return (
    <>
      <div className="team-password-box handover-password">
        <span>Startkennwort · nur jetzt sichtbar</span>
        <code>{password}</code>
        <Button
          type="button"
          variant="outline"
          aria-label={copied ? "Kennwort kopiert" : "Kennwort kopieren"}
          disabled={state === "copying"}
          onClick={copy}
        >
          {copied ? <Check size={17} /> : <Copy size={17} />}
        </Button>
      </div>
      {state === "manual" && (
        <p className="field-error" role="alert">
          Kopieren war nicht möglich. Bitte das Startkennwort markieren und manuell kopieren.
        </p>
      )}
    </>
  );
}

export function TeamPage() {
  const view = useAdminCompanyView();
  return view
    ? <AdminTeam key={view.userId + ":" + view.companyId} view={view} />
    : <TeamContent view={null} />;
}

function AdminTeam({ view }: { view: NonNullable<ReturnType<typeof useAdminCompanyView>> }) {
  const query = useAdminTeam(view.companyId);
  return <TeamContent view={view} adminTeam={query} />;
}

function TeamContent({ view, adminTeam }: {
  view: ReturnType<typeof useAdminCompanyView>;
  adminTeam?: ReturnType<typeof useAdminTeam>;
}) {
  const readOnly = !!view;
  const navigate = useNavigate();
  const [access, setAccess] = useState<AccountAccess | null>(null);
  const [customerAlias, setOwnAlias] = useState<string | null>(null);
  const [customerTeam, setWorkspace] = useState<TeamWorkspace | null>(null);
  const [customerError, setLoadError] = useState("");
  // Query failures can retain previously loaded data in cache. Never leave
  // a reader list or leader alias on screen after access has been revoked.
  const roster = adminTeam?.isSuccess ? adminTeam.data : null;
  const workspace = readOnly ? roster : customerTeam;
  const ownAlias = readOnly ? roster?.leader_alias : customerAlias;
  const loadError = readOnly ? adminTeam?.error?.message : customerError;
  const [formOpen, setFormOpen] = useState(false);
  const [branchFilter, setBranchFilter] = useState("");
  const [branchId, setBranchId] = useState("");
  const [first, setFirst] = useState("");
  const [last, setLast] = useState("");
  const [checkVersion, setCheckVersion] = useState(0);
  const [check, setCheck] = useState({ key: "", alias: "", error: "" });
  const selectedBranch = workspace?.branches.find(branch => branch.id === branchId);
  const base = personalAlias(first, last, workspace?.company.name ?? "", selectedBranch?.city ?? "");
  const checkKey = JSON.stringify([branchId, base, checkVersion]);
  const alias = check.key === checkKey ? check.alias : "";
  useEffect(() => {
    if (readOnly || !formOpen || !base || !branchId) return;
    let current = true;
    const timer = window.setTimeout(async () => {
      try {
        const name = await suggestReaderAlias(branchId, base);
        if (current) setCheck({ key: checkKey, alias: name, error: "" });
      } catch {
        if (current) setCheck({ key: checkKey, alias: "", error: "Verfügbarkeit konnte nicht geprüft werden." });
      }
    }, 250);
    return () => { current = false; window.clearTimeout(timer); };
  }, [readOnly, formOpen, base, branchId, checkKey]);
  const [actionError, setActionError] = useState("");
  const [busy, setBusy] = useState(false);
  const [credentials, setCredentials] = useState<StartCredentials>(null);
  const [expandedReader, setExpandedReader] = useState<string | null>(null);
  const [editTarget, setEditTarget] = useState<TeamReader | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<TeamReader | null>(null);
  const [deleteError, setDeleteError] = useState("");
  const [signingOut, setSigningOut] = useState(false);

  const loadSequence = useRef(0);
  const load = useCallback(async () => {
    const sequence = ++loadSequence.current;
    setLoadError("");
    try {
      const next = await loadTeamWorkspace();
      if (sequence === loadSequence.current) setWorkspace(next);
    } catch (error) {
      if (sequence !== loadSequence.current) return;
      setWorkspace(null);
      setLoadError(
        error instanceof Error ? error.message : "Ihr Team konnte nicht geladen werden.",
      );
    }
  }, []);

  useEffect(() => {
    if (readOnly) return;
    checkAccountAccess()
      .then(async (result) => {
        setAccess(result);
        if (result.kind === "company_member" && result.role === "leitung") await load();
      })
      .catch(() => setAccess({ kind: "anonymous" }));
  }, [load, readOnly]);

  useEffect(() => {
    if (readOnly || access?.kind !== "company_member" || access.role !== "leitung") return;
    let current = true;
    fetchOwnLoginAlias().then(({ alias }) => {
      if (current) setOwnAlias(alias);
    }).catch(() => { if (current) setOwnAlias(null); });
    return () => { current = false; };
  }, [access, readOnly]);

  const signOut = async () => {
    setSigningOut(true);
    await supabase.auth.signOut();
    navigate({ to: "/anmelden", replace: true });
  };

  const submitCreate = async (event: FormEvent) => {
    event.preventDefault();
    if (readOnly || busy) return;
    const branch = selectedBranch;
    if (!branch || !alias) return;
    setActionError("");
    setBusy(true);
    try {
      const result = await createReaderAccess(branchId, alias);
      setCredentials({
        title: "Zugang erstellt",
        alias: result.alias,
        branchName: branch.name,
        password: result.startPassword,
      });
      setFirst("");
      setLast("");
      setFormOpen(false);
      await load();
    } catch (error) {
      setCheckVersion(n => n + 1);
      setActionError(
        error instanceof Error ? error.message : "Der Zugang konnte nicht erstellt werden.",
      );
    } finally {
      setBusy(false);
    }
  };

  const resetPassword = async (reader: TeamReader) => {
    if (readOnly || busy) return;
    setBusy(true);
    setActionError("");
    try {
      const result = await resetReaderPassword(reader.user_id);
      setCredentials({
        title: "Neues Startkennwort",
        alias: reader.alias ?? "Benutzername nicht verfügbar",
        branchName: reader.branch_name,
        password: result.startPassword,
      });
      await load();
    } catch (error) {
      setActionError(
        error instanceof Error
          ? error.message
          : "Das Startkennwort konnte nicht neu gesetzt werden.",
      );
    } finally {
      setBusy(false);
    }
  };

  if (!view && !access)
    return (
      <AppShell>
        <p className="loading-note">Team wird geladen …</p>
      </AppShell>
    );
  if (access?.kind === "anonymous") {
    return (
      <AppShell setup>
        <section className="setup-card auth-status-card">
          <h1>Anmeldung erforderlich</h1>
          <p>Nur die Unternehmensleitung kann das eigene Team verwalten.</p>
          <Button variant="gold" asChild>
            <Link to="/anmelden">Zur Anmeldung</Link>
          </Button>
        </section>
      </AppShell>
    );
  }
  if (access?.kind === "pending" || access?.kind === "rejected" || access?.kind === "no_access") {
    return (
      <AppShell setup>
        <div className="auth-stage auth-stage-centered">
          <AccessStatusCard access={access} onSignOut={signOut} signingOut={signingOut} />
        </div>
      </AppShell>
    );
  }
  const company = view ?? (access?.kind === "company_member" && access.role === "leitung" ? access : null);
  if (!company) {
    return (
      <AppShell setup>
        <section className="setup-card auth-status-card">
          <ShieldX size={28} />
          <h1>Kein Team-Zugriff</h1>
          <p>
            Dieser Bereich ist ausschließlich für die Unternehmensleitung des eigenen freigegebenen
            Unternehmens.
          </p>
          <Button variant="outline" onClick={signOut}>
            Abmelden
          </Button>
        </section>
      </AppShell>
    );
  }

  const branches = [...(workspace?.branches ?? [])].sort((a, b) => teamCollator.compare(a.name, b.name));
  const filterId = branches.some(branch => branch.id === branchFilter) ? branchFilter : "";
  const visibleReaders = (workspace?.readers ?? [])
    .filter(reader => !filterId || reader.branch_id === filterId)
    .sort(compareReaders);
  return (
    <AppShell>
      {!formOpen && <>
      <header className="dashboard-header">
        <div className="page-heading">
          <h1>Team</h1>
          <CompanySignature name={company.companyName} />
        </div>
        <div className="header-actions">
          <SignOutButton />
        </div>
      </header>

      <section className="team-own-access" aria-labelledby="own-access-title">
        <span className="team-summary-icon" aria-hidden="true"><UserRound size={26} /></span>
        <div>
          <h2 id="own-access-title">{readOnly ? "Zugang der Unternehmensleitung" : "Mein Zugang"}</h2>
          <strong>{ownAlias && `${ownAlias} · `}Unternehmensleitung</strong>
          <p>{readOnly ? "Die Unternehmensleitung kann" : "Sie können"} für alle Standorte von {company.companyName} ablesen.</p>
        </div>
      </section>

      </>}
      {formOpen && workspace && (
        <div className="personal-setup">
          <div className="personal-steps"><span>✓ Zugang anlegen</span><strong>② Benutzername festlegen</strong></div>
          <h1>Persönlicher Benutzername</h1>
          <form className="setup-card personal-form" onSubmit={submitCreate}>
            <fieldset disabled={busy}>
              <label>Vorname<input autoFocus required value={first} onChange={e => setFirst(e.target.value)} /></label>
              <label>Nachname<input required value={last} onChange={e => setLast(e.target.value)} /></label>
              <label className="personal-wide">Standort auswählen<BranchSelect branches={workspace.branches.map(b => ({id:b.id,name:teamLocation(b)}))} value={branchId} onValueChange={setBranchId} disabled={busy} /></label>
              <label>Unternehmen<div className="personal-locked"><input readOnly value={workspace.company.name} /><LockKeyhole size={16}/></div></label>
              <label>Stadt<div className="personal-locked"><input readOnly value={selectedBranch?.city || ""} /><LockKeyhole size={16}/></div></label>
              <small className="personal-wide">Automatisch aus Vorname.Nachname.Unternehmen.Stadt</small>
              {selectedBranch && !selectedBranch.city?.trim() && (
                <p className="personal-wide" role="status">
                  Bitte ergänzen Sie zuerst den Ort des Standorts unter „Standorte“.
                </p>
              )}
              {first.trim() && last.trim() && selectedBranch?.city?.trim() && !base && <p className="personal-wide" role="alert">Für den Benutzernamen werden Buchstaben oder Ziffern in jedem Namensbestandteil benötigt.</p>}
              {alias && alias !== base && <p className="personal-notice personal-wide">{base} ist bereits vergeben.</p>}
              <label className="personal-wide">Vorgeschlagener Benutzername
                <div className="personal-result"><input readOnly value={alias || base} /><span role="status">{alias ? "✓ Verfügbar" : base && check.key !== checkKey ? "Wird geprüft …" : ""}</span></div>
              </label>
              {check.key === checkKey && check.error && <div className="personal-wide" role="alert">{check.error} <Button type="button" variant="outline" onClick={() => setCheckVersion(n => n + 1)}>Erneut prüfen</Button></div>}
              <div className="personal-actions personal-wide">
                <Button type="button" variant="outline" onClick={() => {setFormOpen(false); setCheck({key:"",alias:"",error:""}); setActionError("");}}>Abbrechen</Button>
                <Button type="submit" variant="gold" disabled={!alias || busy}>Benutzername übernehmen <ArrowRight size={17}/></Button>
              </div>
            </fieldset>
          </form>
        </div>
      )}

      {actionError && (
        <p className="field-error team-action-error" role="alert">
          {actionError}
        </p>
      )}
      {!formOpen && (loadError ? (
        <section className="setup-card" role="alert">
          <h2>Team nicht verfügbar</h2>
          <p>{loadError}</p>
          <Button variant="outline" onClick={() => readOnly ? void adminTeam?.refetch() : void load()}>
            Erneut versuchen
          </Button>
        </section>
      ) : !workspace ? (
        <p className="loading-note">Team wird geladen …</p>
      ) : (
        <>
          {workspace.company.id === company.companyId && (
            <StaffSection
              key={company.companyId}
              companyId={company.companyId}
              readers={workspace.readers}
              onRosterChange={load}
            />
          )}
          {!workspace.branches.length && (
            <section className="setup-card">
              <h2>Zuerst einen Standort anlegen</h2>
              <p>
                Ablesezugänge können erst angelegt werden, wenn Ihrem Unternehmen ein Standort zugeordnet
                ist.
              </p>
              <Button variant="gold" asChild>
                <CompanyLink to="/filialen">Zu meinen Standorten</CompanyLink>
              </Button>
            </section>
          )}
          <section className="team-list-section">
            <div className="section-heading">
              <h2>
                <Users size={23} />
                Ablesende
              </h2>
              <span>
                {visibleReaders.length} {visibleReaders.length === 1 ? "Zugang" : "Zugänge"}
              </span>
            </div>
              <div className="team-list">
                <div className="team-list-head team-filter-head flex-wrap">
                  <BranchSelect branches={branches.map(b => ({id:b.id,name:teamLocation(b)}))} value={filterId} emptyOption="Alle Standorte"
                    ariaLabel="Nach Standort filtern" showCity={false} onValueChange={value => {
                      setBranchFilter(value);
                      setExpandedReader(null);
                    }} />
                  <span>Name</span>
                  <span>Status</span>
                  <div className="flex flex-wrap items-center justify-between gap-2 max-[1000px]:ml-auto">
                    <span className="max-[1000px]:hidden">Aktionen</span>
                    <Button
                      variant="gold"
                      disabled={readOnly || !workspace?.branches.length || busy}
                      onClick={() => {
                        // Never carry a previous reader's location into a new account.
                        setBranchId(filterId || (branches.length === 1 ? branches[0]!.id : ""));
                        setFirst("");
                        setLast("");
                        setCheckVersion(n => n + 1);
                        setFormOpen(true);
                        setActionError("");
                      }}
                    >
                      <UserPlus size={17} />
                      Ablesende hinzufügen
                    </Button>
                  </div>
                </div>
                {!workspace.readers.length && (
                  <div className="setup-card cloud-empty">
                <UsersRound size={28} />
                <p>Noch keine Ablesenden vorhanden. Legen Sie den ersten persönlichen Zugang an.</p>
              </div>
                )}
                {workspace.readers.length > 0 && !visibleReaders.length && <p className="team-filter-empty">An diesem Standort sind keine Ablesenden hinterlegt.</p>}
                {visibleReaders.map((reader, index) => {
                  const key = `${reader.user_id}-${reader.branch_id}`;
                  const expanded = expandedReader === key;
                  const displayName = readerName(reader) || "Ablesezugang";
                  return (
                    <article className={index > 0 && visibleReaders[index - 1]?.branch_id !== reader.branch_id ? "team-row team-branch-start" : "team-row"} key={key}>
                      <span data-label="Standort">{teamLocation(workspace.branches.find(b => b.id === reader.branch_id) ?? {name: reader.branch_name})}</span>
                      <div data-label="Name">
                        <button type="button" className="team-reader-name" aria-expanded={expanded}
                          aria-controls={`reader-alias-${key}`}
                          onClick={() => setExpandedReader(expanded ? null : key)}>
                          <ChevronRight size={17} aria-hidden="true" />
                          {displayName}
                        </button>
                      </div>
                      <span
                        data-label="Status"
                        className={`team-status ${reader.active ? (reader.must_change_password ? "is-pending" : "is-active") : "is-revoked"}`}
                      >
                        {readerStatus(reader)}
                      </span>
                      <div className="team-row-actions">
                        {reader.active && (
                          <Button
                            variant="outline"
                            size="sm"
                            disabled={readOnly || busy}
                            onClick={() => resetPassword(reader)}
                          >
                            <KeyRound size={15} />
                            Kennwort neu vergeben
                          </Button>
                        )}
                        <Button variant="outline" size="sm" disabled={readOnly || busy} onClick={() => { setDeleteError(""); setDeleteTarget(reader); }}>
                          <Trash2 size={15} /> Löschen
                        </Button>
                        {reader.active && !reader.revoked_at && (
                          <Button variant="gold" size="sm" disabled={readOnly || busy}
                            aria-label={displayName + " bearbeiten"}
                            onClick={() => setEditTarget(reader)}>
                            <Pencil size={15} /> Bearbeiten
                          </Button>
                        )}
                      </div>
                      <div className="team-reader-detail" id={`reader-alias-${key}`} hidden={!expanded}>
                        <span>Benutzername</span> <strong>{reader.alias ?? "Nicht verfügbar"}</strong>
                      </div>
                    </article>
                  );
                })}
              </div>
          </section>
        </>
      ))}

      {editTarget && !readOnly && workspace?.company.id === company.companyId && (
        <ReaderNameEditor companyId={company.companyId} reader={editTarget}
          close={() => setEditTarget(null)} refresh={load} />
      )}

      <AlertDialog
        open={!!credentials}
        onOpenChange={(open) => {
          if (!open) {
            setCredentials(null);
          }
        }}
      >
        <AlertDialogContent className="team-credentials-dialog">
          <AlertDialogHeader>
            <AlertDialogTitle><KeyRound size={24} /> {credentials?.title}</AlertDialogTitle>
            <AlertDialogDescription>Standort {credentials?.branchName}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogCancel className="handover-close" aria-label="Schließen"><X size={18}/></AlertDialogCancel>
          <div className="handover-alias"><span>Benutzername</span><strong>{credentials?.alias}</strong></div>
          {credentials && <StartPassword password={credentials.password} />}
          {credentials && <ReaderLoginShare alias={credentials.alias} startPassword={credentials.password} />}
          <details className="reader-login-qr-secondary">
            <summary>
              <QrCode size={17} />
              QR-Code anzeigen
            </summary>
            <ReaderLoginQr />
          </details>
          <AlertDialogFooter>
            <AlertDialogAction
              onClick={() => {
                setCredentials(null);
              }}
            >
              Fertig
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <AlertDialog open={!!deleteTarget} onOpenChange={open => { if (!open && !busy) setDeleteTarget(null); }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Ablesezugang löschen?</AlertDialogTitle>
            <AlertDialogDescription>Der Zugang von „{deleteTarget?.alias}“ für „{deleteTarget?.branch_name}“ wird endgültig gelöscht. Bisherige Ablesungen bleiben erhalten.</AlertDialogDescription>
          </AlertDialogHeader>
          {deleteError && <p role="alert" className="field-error">{deleteError}</p>}
          <AlertDialogFooter>
            <AlertDialogCancel disabled={busy}>Abbrechen</AlertDialogCancel>
            <AlertDialogAction className="button-destructive" disabled={busy} onClick={async event => {
              event.preventDefault();
              if (readOnly || !deleteTarget || busy) return;
              setBusy(true);
              setDeleteError("");
              try {
                await deleteReaderAccess(deleteTarget);
                setDeleteTarget(null);
                await load();
              } catch {
                setDeleteError("Löschen fehlgeschlagen. Bitte prüfen Sie die Standortzuordnung und versuchen Sie es erneut.");
              } finally {
                setBusy(false);
              }
            }}>Endgültig löschen</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

    </AppShell>
  );
}
