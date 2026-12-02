import { createFileRoute, Link } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { Search, ArrowRight, RefreshCw } from "lucide-react";
import { AppShell } from "@/components/app-shell";
import { BrandMonogram } from "@/components/brand-logo";
import { Button } from "@/components/ui/button";
import { filterCompanies, loadAdminCompanies } from "@/lib/admin-companies";

export const Route = createFileRoute("/administrator/unternehmen/")({
  ssr: false,
  head: () => ({ meta: [
    { title: "TheNumbersCheck – Unternehmen" },
    { name: "description", content: "Freigeschaltete Unternehmen und ihre Standorte für die TNC-Administration." },
    { property: "og:title", content: "TheNumbersCheck – Unternehmen" },
    { property: "og:description", content: "Geschützte Unternehmensverwaltung von TheNumbersCheck." },
    { property: "og:type", content: "website" },
    { name: "twitter:card", content: "summary" },
    { name: "robots", content: "noindex" },
  ] }),
  component: CompaniesPage,
});

function CompaniesPage() {
  const [search, setSearch] = useState("");
  const query = useQuery({ queryKey: ["tnc-admin-companies"], queryFn: () => loadAdminCompanies(), retry: false });
  const companies = filterCompanies(query.data ?? [], search);
  return <AppShell adminOnlyNav>
    <header className="admin-page-head"><div className="admin-page-title"><BrandMonogram /><h1>Unternehmen</h1></div></header>
    <section className="admin-companies-section" aria-label="Unternehmensliste">
      <label className="admin-company-search"><Search aria-hidden="true" size={21} /><span className="sr-only">Unternehmen suchen</span><input type="search" placeholder="Unternehmen suchen" value={search} onChange={event => setSearch(event.target.value)} /></label>
      <div className="admin-tabs-divider" />
      {query.isPending ? <p role="status" className="admin-empty-state">Unternehmen werden geladen …</p> : query.isError ? <div role="alert"><p className="field-error">{query.error.message}</p><Button variant="outline" onClick={() => void query.refetch()}><RefreshCw size={16} />Erneut versuchen</Button></div> : companies.length === 0 ? <p role="status" className="admin-empty-state">{search.trim() ? "Keine Unternehmen zur Suche gefunden." : "Noch keine Unternehmen freigeschaltet."}</p> :
        <table className="admin-company-table"><thead><tr><th>Unternehmen</th><th>Standorte</th><th>Aktion</th></tr></thead><tbody>{companies.map(company => <tr key={company.id}><th scope="row">{company.name}</th><td data-label="Standorte">{company.branch_count}</td><td><Button variant="gold" asChild><Link to="/administrator/unternehmen/$companyId" params={{ companyId: company.id }} aria-label={`${company.name} öffnen`}>Öffnen<ArrowRight size={16} /></Link></Button></td></tr>)}</tbody></table>}
    </section>
  </AppShell>;
}