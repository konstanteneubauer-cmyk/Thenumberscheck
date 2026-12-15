import { Building2, ChevronDown, MapPin, Network, Users } from "lucide-react";
import type { RegionPlan } from "@/components/company-region-fields";
import "./company-organization-preview.css";

function SiteList({ sites, title }: { sites: RegionPlan["sites"]; title: string }) {
  return (
    <div className="org-site-list">
      <div className="org-list-heading">
        <span>{title}</span>
        <span>{sites.length}</span>
      </div>
      {sites.length ? (
        <ul>
          {sites.map(site => (
            <li key={site.id} title={site.city || undefined}>
              <MapPin aria-hidden="true" />
              {site.name}
            </li>
          ))}
        </ul>
      ) : <p>Noch kein Standort zugeordnet</p>}
    </div>
  );
}

export function CompanyOrganizationPreview({ plan, branchManagers }: {
  plan: RegionPlan;
  branchManagers: boolean;
}) {
  const { regions, owners, sites, unassigned } = plan;
  const grouped = regions.map(() => [] as RegionPlan["sites"]);
  for (const site of sites) {
    const index = owners.get(site.id);
    if (index !== undefined) grouped[index]?.push(site);
  }
  const title = branchManagers ? "Standortleitungen" : "Standorte";
  return (
    <figure className="org-preview">
      <figcaption className="org-heading">
        <Network aria-hidden="true" />
        <h2>Organigramm</h2>
        <span>Vorschau</span>
      </figcaption>
      <div className="org-tree">
        <div className="org-company">
          <Building2 aria-hidden="true" />
          <div>
            <span>Unternehmensleitung</span>
            <strong>Ihr Unternehmen</strong>
          </div>
        </div>
        {regions.length > 0 ? (
          <div className="org-regions" data-columns={regions.length > 3 ? "stack" : regions.length}>
            {regions.map((region, i) => (
              <details key={i} open={regions.length <= 3} className="org-region">
                <summary>
                  <Users aria-hidden="true" />
                  <span>
                    Regionalleitung
                    <strong>{region.name.trim() || "Region " + (i + 1)}</strong>
                    <small>{region.branchIds.length === 1 ? "1 Standort" : region.branchIds.length + " Standorte"}</small>
                  </span>
                  <ChevronDown aria-hidden="true" />
                </summary>
                <SiteList title={title} sites={grouped[i]!} />
              </details>
            ))}
          </div>
        ) : (
          <div className="org-direct"><SiteList title={title} sites={sites} /></div>
        )}
        {regions.length > 0 && unassigned.length > 0 && (
          <div className="org-unassigned">
            <SiteList title="Noch nicht zugeordnet" sites={unassigned} />
          </div>
        )}
      </div>
      <div className="org-totals" aria-live="polite">
        <span><Users aria-hidden="true" />{regions.length === 1 ? "1 Regionalleitung" : regions.length + " Regionalleitungen"}</span>
        <span><MapPin aria-hidden="true" />{sites.length === 1 ? "1 Standort" : sites.length + " Standorte"}</span>
      </div>
    </figure>
  );
}
