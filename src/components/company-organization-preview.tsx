import { Building2, MapPin, Network, Users } from "lucide-react";
import "./company-organization-preview.css";

// Illustrative labels only. The settings switches don't assign staff or regions.
const exampleSites = ["Innenstadt", "West", "Nord"];

export function CompanyOrganizationPreview({
  branchCount,
  regional,
  branchManagers,
}: {
  branchCount: number;
  regional: boolean;
  branchManagers: boolean;
}) {
  const count = Number.isSafeInteger(branchCount) && branchCount > 0 ? branchCount : 0;
  const sites = exampleSites.slice(0, count);
  const remaining = count - sites.length;

  return (
    <figure className="org-preview">
      <figcaption className="org-heading">
        <Network aria-hidden="true" />
        <h2>Organigramm</h2>
        <span>Beispiel</span>
      </figcaption>
      <div className="org-tree" aria-live="polite" aria-atomic="true">
        <div className="org-level org-company">
          <Building2 aria-hidden="true" />
          <div>
            <span>Unternehmensleitung</span>
            <strong>Ihr Unternehmen</strong>
          </div>
        </div>

        {regional && (
          <div className="org-level org-region">
            <Users aria-hidden="true" />
            <div>
              <span>Regionalleitung</span>
              <strong>Region Harz</strong>
            </div>
          </div>
        )}

        {sites.length > 0 ? (
          <ul className="org-sites">
            {sites.map(site => (
              <li key={site}>
                <div className="org-site">
                  <MapPin aria-hidden="true" />
                  <span>{branchManagers ? "Standortleitung" : "Standort"}</span>
                  <strong>{site}</strong>
                </div>
              </li>
            ))}
          </ul>
        ) : (
          <p>Bitte geben Sie die Anzahl Ihrer Standorte ein.</p>
        )}
        {remaining > 0 && (
          <p>{remaining === 1 ? "+ 1 weiterer Standort" : "+ " + remaining.toLocaleString("de-DE") + " weitere Standorte"}</p>
        )}
      </div>
    </figure>
  );
}
