import { Link } from "@tanstack/react-router";
import { createContext, forwardRef, useContext, type ComponentPropsWithoutRef } from "react";

// Presentation scope only. The caller stays signed in under their real identity.
// A URL alone never provides access: the parent admin route and the workspace
// RPC must both succeed before the provider is mounted.
export type CompanyScope = { userId: string; companyId: string; companyName: string };
export type AdminCompanyView = CompanyScope & { path: string; canReadJobs?: boolean };
export const AdminCompanyContext = createContext<AdminCompanyView | null>(null);
export function useAdminCompanyView() {
  return useContext(AdminCompanyContext);
}

export type ComparisonSearch = {
  artikel?: string | undefined;
  monat?: string | undefined;
  bereich?: "strom" | "wasser" | undefined;
  standort?: string | undefined;
};
export function comparisonSearch(q: Record<string, unknown>): ComparisonSearch {
  return {
    artikel: typeof q["artikel"] === "string" ? q["artikel"] : undefined,
    monat:
      typeof q["monat"] === "string" && /^\d{4}-(0[1-9]|1[0-2])$/.test(q["monat"])
        ? q["monat"]
        : undefined,
    bereich: q["bereich"] === "strom" || q["bereich"] === "wasser" ? q["bereich"] : undefined,
    standort: typeof q["standort"] === "string" ? q["standort"] : undefined,
  } as const;
}

export type JobSearch = { monat?: string; auftrag?: string };

export function jobSearch(q: Record<string, unknown>): JobSearch {
  const result: JobSearch = {};
  if (typeof q["monat"] === "string" && /^\d{4}-(0[1-9]|1[0-2])$/.test(q["monat"])) result.monat = q["monat"];
  if (typeof q["auftrag"] === "string" && /^[a-zA-Z0-9-]{1,80}$/.test(q["auftrag"])) result.auftrag = q["auftrag"];
  return result;
}

export function adminSearch(q: Record<string, unknown>): ComparisonSearch & { ansicht?: string; auftrag?: string } {
  const page = q["ansicht"];
  return {
    ...(typeof page === "string" ? { ansicht: page } : {}),
    ...(page === "uebersichten" ? comparisonSearch(q) : page === "einsaetze" ? jobSearch(q) : {}),
  };
}

// A closed set of views is rendered by the workspace. Do not follow arbitrary
// links from the search string or persist an impersonation flag in storage.
export function adminDestination(companyId: string, path: string, target?: ComparisonSearch & { auftrag?: string }) {
  return {
    to: "/administrator/unternehmen/$companyId" as const,
    params: { companyId },
    search: { ...target, ansicht: path.slice(1) },
  };
}

type CompanyLinkProps = Pick<ComponentPropsWithoutRef<"a">, "className" | "children"> & {
  to:
    | "/uebersichten"
    | "/filialen"
    | "/einrichtung"
    | "/kennzahlen"
    | "/einstellungen"
    | "/team"
    | "/einsaetze";
  search?: ComparisonSearch & { auftrag?: string };
};

// Deep links from priorities, savings and settings must stay inside the
// selected company. Ordinary customer links keep their original destinations.
export const CompanyLink = forwardRef<HTMLAnchorElement, CompanyLinkProps>(function CompanyLink(
  { to, search, ...props },
  ref,
) {
  const view = useAdminCompanyView();
  if (view) return <Link {...adminDestination(view.companyId, to, search)} {...props} ref={ref} />;
  if (to === "/uebersichten") return <Link to={to} search={search ?? {}} {...props} ref={ref} />;
  if (to === "/einsaetze") return <Link to={to} search={jobSearch({ ...search })} {...props} ref={ref} />;
  return <Link to={to} {...props} ref={ref} />;
});
