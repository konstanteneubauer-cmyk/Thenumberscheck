import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useCallback, useEffect, useState, type FormEvent } from "react";
import {
  Check,
  Copy,
  KeyRound,
  LogOut,
  LockKeyhole,
  ArrowRight,
  QrCode,
  ShieldX,
  Share2,
  Trash2,
  UserPlus,
  Users,
  UsersRound,
} from "lucide-react";
import { personalAlias } from "@/lib/personal-alias";
import { AppShell } from "@/components/app-shell";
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
import { checkAccountAccess, type AccountAccess } from "@/lib/account-auth";
import {
  createReaderAccess,
  deleteReaderAccess,
  loadTeamWorkspace,
  readerStatus,
  resetReaderPassword,
  revokeReaderAccess,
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
        content: "Persönliche Ableser-Zugänge für die eigenen Filialen verwalten.",
      },
      { property: "og:title", content: "TheNumbersCheck – Team" },
      { property: "og:description", content: "Filialgebundene Ableser sicher verwalten." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
      { name: "robots", content: "noindex" },
    ],
  }),
  component: TeamPage,
});

type StartCredentials = { alias: string; branchName: string; password: string } | null;

function TeamPage() {
  const navigate = useNavigate();
  const [access, setAccess] = useState<AccountAccess | null>(null);
  const [workspace, setWorkspace] = useState<TeamWorkspace | null>(null);
  const [loadError, setLoadError] = useState("");
  const [formOpen, setFormOpen] = useState(false);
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
    if (!formOpen || !base || !branchId) return;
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
  }, [formOpen, base, branchId, checkKey]);
  const [actionError, setActionError] = useState("");
  const [busy, setBusy] = useState(false);
  const [credentials, setCredentials] = useState<StartCredentials>(null);
  const [copied, setCopied] = useState(false);
  const [qrReader, setQrReader] = useState<TeamReader | null>(null);
  const [shareReader, setShareReader] = useState<TeamReader | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<TeamReader | null>(null);
  const [deleteError, setDeleteError] = useState("");
  const [revokeTarget, setRevokeTarget] = useState<TeamReader | null>(null);
  const [signingOut, setSigningOut] = useState(false);

  const load = useCallback(async () => {
    setLoadError("");
    try {
      const next = await loadTeamWorkspace();
      setWorkspace(next);
      setQrReader((current) =>
        current
          ? (next.readers.find(
              (reader) =>
                reader.user_id === current.user_id && reader.branch_id === current.branch_id,
            ) ?? null)
          : null,
      );
      setBranchId((current) => current || next.branches[0]?.id || "");
    } catch (error) {
      setWorkspace(null);
      setLoadError(
        error instanceof Error ? error.message : "Ihr Team konnte nicht geladen werden.",
      );
    }
  }, []);

  useEffect(() => {
    checkAccountAccess()
      .then(async (result) => {
        setAccess(result);
        if (result.kind === "company_member" && result.role === "leitung") await load();
      })
      .catch(() => setAccess({ kind: "anonymous" }));
  }, [load]);

  const signOut = async () => {
    setSigningOut(true);
    await supabase.auth.signOut();
    navigate({ to: "/anmelden", replace: true });
  };

  const submitCreate = async (event: FormEvent) => {
    event.preventDefault();
    if (busy) return;
    const branch = selectedBranch;
    if (!branch || !alias) return;
    setActionError("");
    setBusy(true);
    try {
      const result = await createReaderAccess(branchId, alias);
      setCredentials({
        alias: result.alias,
        branchName: branch.name,
        password: result.startPassword,
      });
      setCopied(false);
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
    if (busy) return;
    setBusy(true);
    setActionError("");
    try {
      const result = await resetReaderPassword(reader.user_id);
      setCredentials({
        alias: reader.alias ?? "Benutzername nicht verfügbar",
        branchName: reader.branch_name,
        password: result.startPassword,
      });
      setCopied(false);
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

  const confirmRevoke = async () => {
    if (!revokeTarget || busy) return;
    setBusy(true);
    setActionError("");
    try {
      await revokeReaderAccess(revokeTarget.user_id);
      setRevokeTarget(null);
      await load();
    } catch (error) {
      setActionError(
        error instanceof Error ? error.message : "Der Zugriff konnte nicht entzogen werden.",
      );
    } finally {
      setBusy(false);
    }
  };

  const copyPassword = async () => {
    if (!credentials) return;
    await navigator.clipboard.writeText(credentials.password);
    setCopied(true);
  };

  if (!access)
    return (
      <AppShell>
        <p className="loading-note">Team wird geladen …</p>
      </AppShell>
    );
  if (access.kind === "anonymous") {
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
  if (access.kind === "pending" || access.kind === "rejected" || access.kind === "no_access") {
    return (
      <AppShell setup>
        <div className="auth-stage auth-stage-centered">
          <AccessStatusCard access={access} onSignOut={signOut} signingOut={signingOut} />
        </div>
      </AppShell>
    );
  }
  if (access.kind !== "company_member" || access.role !== "leitung") {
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

  const activeCount = workspace?.readers.filter((reader) => reader.active).length ?? 0;
  return (
    <AppShell>
      {!formOpen && <>
      <header className="dashboard-header">
        <div className="page-heading">
          <h1>Team</h1>
          <p>{access.companyName} · Persönliche Ableser-Zugänge</p>
        </div>
        <div className="header-actions">
          <Button
            variant="gold"
            disabled={!workspace?.branches.length || busy}
            onClick={() => {
              setCheckVersion(n => n + 1);
              setFormOpen(true);
              setActionError("");
            }}
          >
            <UserPlus size={17} />
            Ableser hinzufügen
          </Button>
          <Button variant="outline" onClick={signOut} disabled={signingOut}>
            <LogOut size={16} />
            Abmelden
          </Button>
        </div>
      </header>

      <section className="team-summary" aria-label="Aktive Ableser">
        <span className="team-summary-icon">
          <UsersRound size={26} />
        </span>
        <div>
          <strong>{activeCount}</strong>
          <span>{activeCount === 1 ? "aktiver Ableser" : "aktive Ableser"}</span>
          <p>Jeder Zugang ist persönlich und genau einer eigenen Filiale zugeordnet.</p>
        </div>
      </section>

      </>}
      {formOpen && workspace && (
        <div className="personal-setup">
          <div className="personal-steps"><span>✓ Nutzer anlegen</span><strong>② Benutzername festlegen</strong></div>
          <h1>Persönlicher Benutzername</h1>
          <form className="setup-card personal-form" onSubmit={submitCreate}>
            <fieldset disabled={busy}>
              <label>Vorname<input autoFocus required value={first} onChange={e => setFirst(e.target.value)} /></label>
              <label>Nachname<input required value={last} onChange={e => setLast(e.target.value)} /></label>
              <label className="personal-wide">Filiale auswählen<select value={branchId} onChange={e => setBranchId(e.target.value)}>
                {workspace.branches.map(b => <option key={b.id} value={b.id}>{b.name}{b.city ? " · " + b.city : ""}</option>)}
              </select></label>
              <label>Unternehmen<div className="personal-locked"><input readOnly value={workspace.company.name} /><LockKeyhole size={16}/></div></label>
              <label>Stadt<div className="personal-locked"><input readOnly value={selectedBranch?.city || ""} /><LockKeyhole size={16}/></div></label>
              <small className="personal-wide">Automatisch aus Vorname.Nachname.Unternehmen.Stadt</small>
              {!selectedBranch?.city?.trim() && <p className="personal-wide" role="status">Bitte ergänzen Sie zuerst den Ort der Filiale unter „Filialen“.</p>}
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
          <Button variant="outline" onClick={load}>
            Erneut versuchen
          </Button>
        </section>
      ) : !workspace ? (
        <p className="loading-note">Team wird geladen …</p>
      ) : (
        <>
          {!workspace.branches.length && (
            <section className="setup-card">
              <h2>Zuerst eine Filiale anlegen</h2>
              <p>
                Ableser können erst erstellt werden, wenn Ihrem Unternehmen eine Filiale zugeordnet
                ist.
              </p>
              <Button variant="gold" asChild>
                <Link to="/filialen">Zu meinen Filialen</Link>
              </Button>
            </section>
          )}
          <section className="team-list-section">
            <div className="section-heading">
              <h2>
                <Users size={23} />
                Ableser
              </h2>
              <span>
                {workspace.readers.length} {workspace.readers.length === 1 ? "Zugang" : "Zugänge"}
              </span>
            </div>
            {!workspace.readers.length ? (
              <div className="setup-card cloud-empty">
                <UsersRound size={28} />
                <p>Noch keine Ableser vorhanden. Legen Sie den ersten persönlichen Zugang an.</p>
              </div>
            ) : (
              <div className="team-list">
                <div className="team-list-head" aria-hidden="true">
                  <span>Benutzername</span>
                  <span>Filiale</span>
                  <span>Status</span>
                  <span>Aktionen</span>
                </div>
                {workspace.readers.map((reader) => (
                  <article className="team-row" key={`${reader.user_id}-${reader.branch_id}`}>
                    <strong data-label="Benutzername">{reader.alias ?? "Nicht verfügbar"}</strong>
                    <span data-label="Filiale">{reader.branch_name}</span>
                    <span
                      data-label="Status"
                      className={`team-status ${reader.active ? (reader.must_change_password ? "is-pending" : "is-active") : "is-revoked"}`}
                    >
                      {readerStatus(reader)}
                    </span>
                    <div className="team-row-actions">
                      {reader.active && (
                        <>
                          <Button variant="gold" size="sm" disabled={busy} onClick={() => setShareReader(reader)}>
                            <Share2 size={15} /> Anmeldedaten teilen
                          </Button>
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            disabled={busy}
                            onClick={() => setQrReader(reader)}
                          >
                            <QrCode size={15} />
                            Handy-QR
                          </Button>
                          <Button
                            variant="outline"
                            size="sm"
                            disabled={busy}
                            onClick={() => resetPassword(reader)}
                          >
                            <KeyRound size={15} />
                            Startkennwort neu
                          </Button>
                          <Button
                            variant="destructive"
                            size="sm"
                            disabled={busy}
                            onClick={() => setRevokeTarget(reader)}
                          >
                            <ShieldX size={15} />
                            Zugriff entziehen
                          </Button>
                        </>
                      )}
                      <Button variant="outline" size="sm" disabled={busy} onClick={() => { setDeleteError(""); setDeleteTarget(reader); }}>
                        <Trash2 size={15} /> Löschen
                      </Button>
                    </div>
                  </article>
                ))}
              </div>
            )}
          </section>
        </>
      ))}

      <AlertDialog
        open={!!credentials}
        onOpenChange={(open) => {
          if (!open) {
            setCredentials(null);
            setCopied(false);
          }
        }}
      >
        <AlertDialogContent className="team-credentials-dialog">
          <AlertDialogHeader>
            <AlertDialogTitle>
              <KeyRound size={24} />
              Startkennwort nur einmal anzeigen
            </AlertDialogTitle>
            <AlertDialogDescription asChild>
              <div className="team-credentials-copy">
                <p>
                  Zugang für{" "}
                  <strong>{credentials?.alias}</strong> für{" "}
                  <strong>{credentials?.branchName}</strong>.
                </p>
                <p>
                  Der E-Mail-Entwurf enthält das Startkennwort automatisch. Nach dem Schließen kann dieses Kennwort hier nicht
                  wieder angezeigt werden.
                </p>
              </div>
            </AlertDialogDescription>
          </AlertDialogHeader>
          <ReaderLoginShare alias={credentials?.alias} startPassword={credentials?.password} />
          <div className="team-password-box">
            <span>Startkennwort</span>
            <code>{credentials?.password}</code>
            <Button type="button" variant="outline" onClick={copyPassword}>
              {copied ? <Check size={17} /> : <Copy size={17} />}
              {copied ? "Kopiert" : "Kennwort kopieren"}
            </Button>
          </div>
          <p className="team-password-note">
            Beim ersten Anmelden oder nach diesem Reset muss der Ableser ein eigenes Kennwort
            setzen. Nach einem Reset ist dafür eine neue Anmeldung mit dem Startkennwort nötig.
          </p>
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
                setCopied(false);
              }}
            >
              Fertig – sicher übergeben
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <AlertDialog open={!!shareReader} onOpenChange={open => { if (!open) setShareReader(null); }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Anmeldedaten teilen</AlertDialogTitle>
            <AlertDialogDescription>Wählen Sie, wie Sie den Zugang für {shareReader?.alias} weitergeben möchten.</AlertDialogDescription>
          </AlertDialogHeader>
          <ReaderLoginShare alias={shareReader?.alias} active={shareReader?.active} />
          <AlertDialogFooter><AlertDialogAction>Schließen</AlertDialogAction></AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <AlertDialog open={!!deleteTarget} onOpenChange={open => { if (!open && !busy) setDeleteTarget(null); }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Ableserzugang löschen?</AlertDialogTitle>
            <AlertDialogDescription>Der Zugang von „{deleteTarget?.alias}“ für „{deleteTarget?.branch_name}“ wird endgültig gelöscht. Bisherige Ablesungen bleiben erhalten.</AlertDialogDescription>
          </AlertDialogHeader>
          {deleteError && <p role="alert" className="field-error">{deleteError}</p>}
          <AlertDialogFooter>
            <AlertDialogCancel disabled={busy}>Abbrechen</AlertDialogCancel>
            <AlertDialogAction className="button-destructive" disabled={busy} onClick={async event => {
              event.preventDefault();
              if (!deleteTarget || busy) return;
              setBusy(true);
              setDeleteError("");
              try {
                await deleteReaderAccess(deleteTarget);
                setDeleteTarget(null);
                await load();
              } catch {
                setDeleteError("Löschen fehlgeschlagen. Bitte prüfen Sie die Filialzuordnung und versuchen Sie es erneut.");
              } finally {
                setBusy(false);
              }
            }}>Endgültig löschen</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <AlertDialog
        open={!!qrReader}
        onOpenChange={(open) => {
          if (!open) setQrReader(null);
        }}
      >
        <AlertDialogContent className="team-qr-dialog">
          <AlertDialogHeader>
            <AlertDialogTitle>Übergabe für {qrReader?.alias ?? "Ableser"}</AlertDialogTitle>
            <AlertDialogDescription>
              Normale Anmeldung für {qrReader?.branch_name ?? "die zugewiesene Filiale"}. Das
              Teilen enthält kein Kennwort; der QR-Code ersetzt weder Benutzername noch Kennwort.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <ReaderLoginShare alias={qrReader?.alias} active={qrReader?.active ?? false} />
          <ReaderLoginQr />
          <AlertDialogFooter>
            <AlertDialogAction>Schließen</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <AlertDialog
        open={!!revokeTarget}
        onOpenChange={(open) => {
          if (!open && !busy) setRevokeTarget(null);
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Zugriff wirklich entziehen?</AlertDialogTitle>
            <AlertDialogDescription>
              Der Zugang von „{revokeTarget?.alias}“ für „{revokeTarget?.branch_name}“ wird sofort
              gesperrt – auch für eine bestehende Sitzung. Alle vorhandenen Ablesungen bleiben
              erhalten.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={busy}>Abbrechen</AlertDialogCancel>
            <AlertDialogAction
              className="button-destructive"
              disabled={busy}
              onClick={(event) => {
                event.preventDefault();
                void confirmRevoke();
              }}
            >
              {busy ? "Wird entzogen …" : "Ja, Zugriff entziehen"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </AppShell>
  );
}
