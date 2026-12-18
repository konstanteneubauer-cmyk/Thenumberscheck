import { adminDestination, useAdminCompanyView } from "./admin-company-view";
import { Link, useLocation } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { BriefcaseBusiness, Check, Coins, Package, House, MapPin, ChartNoAxesColumnIncreasing, Users, UsersRound, Settings, ArrowLeft, Info, ClipboardList, Building2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { ADMIN_NAV_ACCESS_QUERY_KEY, ADMIN_PENDING_COUNT_QUERY_KEY, checkAdminAccess, fetchAdminPendingRequestCount } from "@/lib/admin-auth";
import { checkAccountAccess } from "@/lib/account-auth";
import { BrandLogo, BrandMonogramLight } from "./brand-logo";
import "./company-page-type.css";
import type { ReactNode } from "react";

const navigation = [
  { name: "Startseite", to: "/dashboard", icon: House },
  { name: "Standorte", to: "/filialen", icon: MapPin },
  { name: "Sparpotential", to: "/sparpotential", icon: Coins },
  { name: "Standortvergleich", to: "/uebersichten", icon: ChartNoAxesColumnIncreasing },
  { name: "Betriebsmittel", to: "/betriebsmittel", icon: Package },
  { name: "Meldungen", to: "/monatsmeldung", icon: ClipboardList },
  { name: "Team", to: "/team", icon: UsersRound },
  { name: "Einsätze", to: "/einsaetze", icon: BriefcaseBusiness },
  { name: "Einstellungen", to: "/einstellungen", icon: Settings },
] as const;
const companyNavigation = navigation.filter(item => item.to !== "/filialen").map(item =>
  item.to === "/monatsmeldung" ? { ...item, name: "Verlauf & Erfassung", to: "/ablesungen" as const } : item,
);
// Deputies and unverified admin roles cannot view personnel costs.
const supportNavigation = companyNavigation.filter(item => item.to !== "/einsaetze");
const readerNavigation = [{ name: "Zählerstände", to: "/ablesung", icon: ClipboardList }] as const;

export function AppShell({
  children,
  setup = false,
  adminOnlyNav = false,
  pendingRequestCount,
}: {
  children: ReactNode;
  setup?: boolean;
  adminOnlyNav?: boolean;
  pendingRequestCount?: number | null;
}) {
  const location = useLocation();
  const view = useAdminCompanyView();
  const path = view?.path ?? location.pathname;
  const { data: adminAccess } = useQuery({
    queryKey: ADMIN_NAV_ACCESS_QUERY_KEY,
    queryFn: () => checkAdminAccess().catch(() => ({ signedIn: false as const })),
    enabled: !view && !setup && !adminOnlyNav,
    staleTime: 30_000,
    retry: false,
  });
  const showAdminNav = !view && (adminOnlyNav || (adminAccess?.signedIn === true && adminAccess.isAdmin));
  const { data: accountAccess } = useQuery({
    queryKey: ["tnc-account-navigation"],
    queryFn: () => checkAccountAccess().catch(() => ({ kind: "anonymous" as const })),
    enabled: !view && !setup && !showAdminNav,
    staleTime: 15_000,
    retry: false,
  });
  const { data: fetchedPendingCount } = useQuery({
    queryKey: ADMIN_PENDING_COUNT_QUERY_KEY,
    queryFn: () => fetchAdminPendingRequestCount(),
    enabled: !setup && showAdminNav && pendingRequestCount === undefined,
    staleTime: 15_000,
    retry: false,
  });
  const badgeCount = pendingRequestCount !== undefined ? pendingRequestCount : (fetchedPendingCount ?? null);
  const isAdminRequestsActive = location.pathname === "/administrator/registrierungsantraege";
  const leaderNavigation = !!view || (accountAccess?.kind === "company_member" && accountAccess.role === "leitung");
  const sectionPath = path === "/verlauf" ? "/monatsmeldung"
    : path === "/kennzahlen" || path === "/einrichtung" || (path === "/filialen" && leaderNavigation) ? "/einstellungen"
    : path;
  const visibleNavigation = showAdminNav
    ? [{ name: "Unternehmen", to: "/administrator/unternehmen" as const, icon: Building2 }, { name: "Stellvertretung", to: "/administrator/stellvertretung" as const, icon: Building2 }]
    : leaderNavigation
      ? view && !view.canReadJobs
        ? supportNavigation
        : companyNavigation
      : accountAccess?.kind === "company_member" && accountAccess.role === "filialleiter"
        ? readerNavigation
        : navigation.filter((item) => item.to !== "/einsaetze" && item.to !== "/betriebsmittel" && item.to !== "/team" && item.to !== "/einstellungen" && item.to !== "/sparpotential" && item.to !== "/uebersichten");

  return (
    <div className="app-shell">
      <aside className="sidebar">
        <div className="brand">
          <span className="brand-plate"><BrandLogo /></span>
        </div>
        {!setup && (
          <nav aria-label="Hauptnavigation" className={leaderNavigation && !showAdminNav ? "company-navigation" : undefined}>
            {showAdminNav && (
              <Button
                variant="nav"
                asChild
                className={isAdminRequestsActive ? "nav-admin-item active-admin" : "nav-admin-item"}
              >
                <Link to="/administrator/registrierungsantraege">
                  <Users aria-hidden="true" />
                  <span className="nav-label">Registrierungsanträge</span>
                  {badgeCount !== null && (
                    <span className="nav-badge" aria-label={`${badgeCount} offene Registrierungsanträge`}>
                      {badgeCount}
                    </span>
                  )}
                </Link>
              </Button>
            )}
            {visibleNavigation.map((item) => (
              <Button
                key={item.to}
                variant="nav"
                asChild
                className={item.to === "/administrator/unternehmen" && location.pathname.startsWith(item.to) ? "active-admin" : sectionPath === item.to ? "active" : ""}
              >
                <Link
                  {...(view ? adminDestination(view.companyId, item.to) : { to: item.to })}
                  className={item.to === "/sparpotential" ? "nav-savings" : item.to === "/uebersichten" ? "nav-comparison" : undefined}
                >
                  <item.icon aria-hidden="true" />
                  <span>{item.name}</span>
                </Link>
              </Button>
            ))}
          </nav>
        )}
        <div className="sidebar-bottom">
          <span className="sidebar-seal"><BrandMonogramLight /></span>
          <span>Mit Überblick. Mit Weitblick.</span>
        </div>
        <svg className="sidebar-wave" viewBox="0 0 240 160" preserveAspectRatio="none" aria-hidden="true">
          <path d="M0 35C100-35 112 110 240 45V160H0Z" className="wave-back" />
          <path d="M0 105C95 75 150 35 240 45V160H0Z" className="wave-front" />
          <path d="M0 35C100-35 112 110 240 45" className="wave-line" />
        </svg>
      </aside>
      <main
        className={setup ? "main-content setup-content" : "main-content"}
        data-company-type={
          companyNavigation.some(item => item.to === path && item.to !== "/sparpotential") ||
          (!setup && sectionPath === "/einstellungen") ||
          undefined
        }
      >
        {view && (
          <div className="admin-company-access">
            <strong>{view.path === "/korrekturen" ? "Admin-Korrekturen" : "Kundenansicht · Nur lesen"} · {view.companyName}</strong>
            <div className="flex flex-wrap items-center gap-2">
              <Button variant="link" asChild>
                <Link to="/administrator/unternehmen"><ArrowLeft size={16} /> Zurück zur Unternehmensliste</Link>
              </Button>
              <Button variant="outline" asChild>
                {view.path === "/korrekturen"
                  ? <Link {...adminDestination(view.companyId, "/dashboard")}>Zur Kundenansicht</Link>
                  : <Link {...adminDestination(view.companyId, "/korrekturen")}>Admin-Korrekturen</Link>}
              </Button>
            </div>
          </div>
        )}
        {children}
      </main>
    </div>
  );
}
export function ComingSoon({ title }: { title: string }) {
  return <AppShell><div className="page-heading"><h1>{title}</h1><p>Dieser Bereich folgt in einer späteren Phase.</p></div><section className="coming-soon"><Info/><h2>Noch nicht verfügbar</h2><p>Im Prototyp sind die Einrichtung und die Startseite verfügbar.</p><Button variant="branch" asChild><Link to="/dashboard"><ArrowLeft/>Zur Startseite</Link></Button></section><DemoNote/></AppShell>;
}
export function DemoNote() { return <div className="demo-note"><Info size={15}/>Demonstrationsmodus · ausschließlich fiktive Daten</div>; }
const setupSteps = [{ n: 1, label: "Unternehmen", to: "/einrichtung" }, { n: 2, label: "Standorte", to: "/filialen" }, { n: 3, label: "Kennzahlen", to: "/kennzahlen" }] as const;
export function SetupProgress({
  current,
  onSelectStep,
  allowAllSteps = false,
}: {
  current: 1 | 2 | 3;
  onSelectStep?: ((step: 1 | 2 | 3) => void) | undefined;
  allowAllSteps?: boolean | undefined;
}) {
  return (
    <ol className="setup-progress" aria-label="Einrichtungsschritte">
      {setupSteps.map((step) => {
        const isCurrent = step.n === current;
        const isDone = step.n < current || (allowAllSteps && !isCurrent);
        const canClick = isDone && !isCurrent;
        return (
          <li key={step.n} className={isCurrent ? "current" : isDone ? "done" : ""} aria-current={isCurrent ? "step" : undefined}>
            {canClick ? (
              onSelectStep ? (
                <button type="button" onClick={() => onSelectStep(step.n)}>
                  <span className="progress-dot"><Check size={13} /></span>
                  {step.label}
                </button>
              ) : (
                <Link to={step.to}><span className="progress-dot"><Check size={13} /></span>{step.label}</Link>
              )
            ) : (
              <span><span className="progress-dot">{step.n}</span>{step.label}</span>
            )}
          </li>
        );
      })}
    </ol>
  );
}
