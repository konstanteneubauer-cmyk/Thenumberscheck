import { useState, type ReactNode } from "react";
import { CompanyLink as Link } from "./admin-company-view";
import {
  ArrowRight,
  ChevronDown,
  CircleCheck,
  ClipboardCheck,
  Coins,
  Droplets,
  Info,
  MapPin,
  Package,
  Zap,
  type LucideIcon,
} from "lucide-react";
import { countedUnit } from "@/lib/material-unit";
import { comparisonNote, unitPrice as priceLabel, usagePercent } from "@/lib/calculation-format";
import { countedBasis, monthName, type ComparisonMetric, type Sample } from "@/lib/site-comparison";
import { regionalMeter, regionalPrices, type ComparisonRegion } from "@/lib/regional-comparison";
import type { UtilityPrices } from "@/lib/utility-prices";
import { dateLabel, euro, num } from "./savings-ui";
import { Button } from "./ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "./ui/select";
import "./regional-comparison.css";

const siteCount = (n: number) => n + (n === 1 ? " Standort" : " Standorte");

export function RegionPicker({
  regions,
  value,
  onChange,
}: {
  regions: ComparisonRegion[];
  value: string | null;
  onChange: (region: string | null) => void;
}) {
  const count = regions.reduce((total, region) => total + region.sites.length, 0);
  return (
    <div role="group" aria-label="Vergleichsansicht" className="regional-picker">
      <button
        type="button"
        className="branch-select-trigger"
        aria-pressed={value === null}
        onClick={() => onChange(null)}
      >
        Alle Standorte
      </button>
      <Select
        value={value === null ? "" : "region:" + value}
        onOpenChange={(open) => {
          if (open && value === null) onChange("");
        }}
        onValueChange={(id) => onChange(id.slice("region:".length))}
      >
        <SelectTrigger className="branch-select-trigger" aria-label={value || "Alle Regionen"}>
          <SelectValue placeholder="Alle Regionen">{value || "Alle Regionen"}</SelectValue>
        </SelectTrigger>
        <SelectContent
          align="end"
          className="branch-select-menu regional-menu"
          collisionPadding={10}
        >
          <SelectItem value="region:">
            <span>Alle Regionen</span>
            <span>{siteCount(count)}</span>
          </SelectItem>
          {regions.map((region) => (
            <SelectItem key={region.name} value={"region:" + region.name}>
              <span>
                {region.name}
                <small>{region.sites.map((s) => s.name).join(", ")}</small>
              </span>
              <span>{siteCount(region.sites.length)}</span>
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  );
}

function Heading({
  icon: Icon,
  children,
  note,
}: {
  icon: LucideIcon;
  children: ReactNode;
  note?: ReactNode;
}) {
  return (
    <div className="rg-heading">
      <Icon aria-hidden="true" />
      <h2>{children}</h2>
      <span>{note}</span>
    </div>
  );
}

function Note({ children }: { children: ReactNode }) {
  return (
    <p className="regional-note">
      <Info size={16} aria-hidden="true" />
      {children}
    </p>
  );
}

type Props = { regions: ComparisonRegion[]; focus: string; metric: ComparisonMetric };

export function RegionalMeter({
  regions,
  focus,
  metric,
  samples,
  prices,
  month,
  onFocus,
  onHistory,
}: Props & {
  samples: Sample[];
  prices: UtilityPrices | undefined;
  month: string;
  onFocus: (region: string) => void;
  onHistory: (site: string) => void;
}) {
  const {
    period,
    stationary,
    groups,
    selected,
    other,
    reference,
    difference,
    details,
    missingPrice,
    potential,
  } = regionalMeter(regions, focus, metric, month, samples, prices);
  if (!selected) return null;
  const water = metric.id === "wasser";
  const unit = water ? "m³" : "kWh";
  const basis = metric.basis.label;
  const quantity = (n: number) => num(n, 3) + " " + unit;
  const sizeLabel = (n: number) => num(n) + " " + countedBasis(basis, n);
  const max = groups[0]?.rate ?? 0;
  const shown = focus ? groups.filter((group) => group === selected || group === other) : groups;
  const gaps = shown.flatMap((g) => g.rows.filter((row) => row.reason));
  const partial = [selected, other].some((group) => group && group.count < group.sites.length);
  const affected = details.filter((row) => row.excess !== null && row.excess > 0);
  const first = affected[0];
  const percent = difference !== null ? usagePercent(difference) : null;
  const windowLabel = period
    ? dateLabel(period.from) + " – " + dateLabel(period.to)
    : monthName(month);
  return (
    <div className="rg-page">
      <div className="rg-overview">
        <section className="rg-panel">
          <Heading icon={water ? Droplets : Zap} note={windowLabel}>
            {metric.label}verbrauch pro {basis}
            {partial && difference !== null && " · Teildaten"}
          </Heading>
          <p className="rg-statement">
            {difference !== null && other ? (
              <>
                <strong>{selected.name}</strong> verbraucht pro {basis}{" "}
                {percent === "0" ? (
                  "etwa gleich viel "
                ) : (
                  <strong className={difference > 0 ? "rg-more" : "rg-best"}>
                    {percent} % {difference > 0 ? "mehr" : "weniger"}{" "}
                  </strong>
                )}
                {metric.label} {percent === "0" ? "wie" : "als"} {other.name}.
              </>
            ) : stationary.length ? (
              <>
                Zählerstand unverändert · {stationary.join(", ")}. Beim Regionswert ausgenommen.
                Bitte prüfen.
              </>
            ) : (
              "Für den Vergleich brauchen zwei Regionen Ablesungen im gleichen Zeitraum."
            )}
          </p>
          {shown.map((group) => (
            <button
              type="button"
              key={group.name}
              className="rg-bar-row"
              onClick={() => onFocus(group.name)}
              aria-pressed={group === selected}
            >
              <span>
                <b>{group.name}</b>
                <small>
                  {group.sites.map((s) => s.name).join(", ") || "Keine Standorte zugeordnet"}
                </small>
              </span>
              {group.rate === null ? (
                <span>Keine vergleichbaren Werte</span>
              ) : (
                <>
                  <span>
                    <span className="rg-track">
                      <span style={{ width: (max ? (100 * group.rate) / max : 0) + "%" }} />
                    </span>
                    <small>
                      {quantity(group.amount)} ÷ {sizeLabel(group.size)}
                      {group.count < group.sites.length && (
                        <b>
                          {" "}
                          · {group.count} von {group.sites.length} Standorten
                        </b>
                      )}
                    </small>
                  </span>
                  <span className="rg-score">
                    {num(group.rate, 4)}{" "}
                    <small>
                      {unit}/{basis}
                    </small>
                  </span>
                </>
              )}
            </button>
          ))}
          <Note>
            Je Region wird der Gesamtverbrauch durch die{" "}
            {metric.basis.key === "area" ? "Gesamtfläche" : "Gesamtkapazität"} geteilt. Nur gleiche
            Ablesezeiträume zählen. {comparisonNote(period)}
          </Note>
        </section>
        <aside className="rg-potential">
          <h3>
            <Coins aria-hidden="true" /> Sparpotential · {selected.name}
          </h3>
          <strong>{euro(potential)}</strong>
          {missingPrice ? (
            <p>Für den Mehrverbrauch fehlt mindestens ein Standortpreis.</p>
          ) : reference !== null && other && potential !== null ? (
            <>
              <p>
                Vergleich mit {other.name} · {num(reference, 4)} {unit} pro {basis}. Nur der
                Mehrverbrauch einzelner Standorte über diesem Wert zählt.
              </p>
              {partial && <p>Schätzung nur für die vergleichbaren Standorte.</p>}
              {first && (
                <b>
                  {affected.length === 1
                    ? quantity(first.excess!) + " × " + priceLabel(first.price!) + "/" + unit
                    : "Summe der Mehrkosten von " + affected.length + " Standorten"}
                </b>
              )}
            </>
          ) : (
            <p>Kein belastbarer Vergleichswert für {monthName(month)}.</p>
          )}
        </aside>
      </div>
      {gaps.length > 0 && (
        <Note>
          Aus dem Vergleich ausgenommen ·{" "}
          {gaps.map((row) => row.site.name + " (" + row.reason + ")").join(", ")}
        </Note>
      )}
      <section className="rg-panel">
        <Heading
          icon={MapPin}
          note={
            other &&
            reference !== null && (
              <>
                Vergleichswert von {other.name} · {num(reference, 4)} {unit}/{basis}
              </>
            )
          }
        >
          {selected.name} · {first ? "Wo entsteht der Mehrverbrauch?" : "Standorte im Detail"}
        </Heading>
        <div className="rg-scroll">
          <table aria-label={"Verbrauch in " + selected.name}>
            <thead>
              <tr>
                <th>Standort</th>
                <th>{basis === "m²" ? "Fläche" : countedBasis(basis, 2)}</th>
                <th>Verbrauch</th>
                <th>Pro {basis}</th>
                <th>Mehrverbrauch</th>
                <th>Mehrkosten</th>
              </tr>
            </thead>
            <tbody>
              {details.map((row) => (
                <tr key={row.site.id} className={row === first ? "rg-highlight" : ""}>
                  <th scope="row">
                    <button
                      type="button"
                      onClick={() => onHistory(row.site.id)}
                      aria-label={"Verlauf öffnen · " + row.site.name}
                    >
                      <MapPin size={16} />
                      {row.site.name}
                    </button>
                  </th>
                  {row.reason ? (
                    <td colSpan={5}>{row.reason}</td>
                  ) : (
                    <>
                      <td data-label={basis === "m²" ? "Fläche" : countedBasis(basis, 2)}>
                        {sizeLabel(row.size)}
                      </td>
                      <td data-label="Verbrauch">{quantity(row.amount!)}</td>
                      <td data-label={"Pro " + basis}>
                        <strong>{quantity(row.rate!)}</strong>
                      </td>
                      <td data-label="Mehrverbrauch">
                        {row.excess === null ? "–" : quantity(row.excess)}
                      </td>
                      <td data-label="Mehrkosten">
                        <strong className={row.cost ? "rg-more" : ""}>{euro(row.cost)}</strong>
                        {row.excess !== null && (
                          <small>
                            {row.price === null
                              ? "Preis fehlt"
                              : priceLabel(row.price) + "/" + unit}
                          </small>
                        )}
                      </td>
                    </>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {!details.length && <Note>Dieser Region sind keine Standorte zugeordnet.</Note>}
        {first && (
          <div className="rg-advice">
            <ClipboardCheck aria-hidden="true" />
            <div>
              <h3>Zuerst {first.site.name} prüfen</h3>
              <p>
                {water
                  ? "Auslastung, Zählerstand und Wasserleitungen prüfen."
                  : "Welche Geräte laufen außerhalb der Öffnungszeiten?"}
              </p>
            </div>
            <Button variant="gold" onClick={() => onHistory(first.site.id)}>
              Verlauf öffnen <ArrowRight />
            </Button>
          </div>
        )}
      </section>
      {first && reference !== null && (
        <Note>
          Rechenweg für {first.site.name} · {quantity(first.amount!)} − ({sizeLabel(first.size)} ×{" "}
          {num(reference, 4)} {unit}/{basis}) ≈ {quantity(first.excess!)} Mehrverbrauch. Die
          Schätzung setzt eine ähnliche Auslastung voraus.
        </Note>
      )}
    </div>
  );
}

export function RegionalPrices({
  regions,
  focus,
  metric,
  closedMonth,
}: Props & { closedMonth?: string | undefined }) {
  const [quantity, setQuantity] = useState(10);
  const [collapsed, setCollapsed] = useState<string[]>([]);
  const { groups, best, known, missing, maximum, current, target, saving } = regionalPrices(
    regions,
    focus,
    metric,
    quantity,
  );
  const unit = countedUnit(1, metric.unit);
  const units = (n: number) => num(n) + " " + countedUnit(n, metric.unit);
  const width = (n: number) => (maximum ? (100 * n) / maximum : 0) + "%";
  const benchmark = best?.site.name;
  return (
    <div className="rg-page">
      <section className="rg-panel">
        <Heading
          icon={Package}
          note={
            (closedMonth
              ? monthName(closedMonth) + " · Nettopreise je "
              : "Aktuelle Nettopreise je ") + unit
          }
        >
          {metric.label} · Preisvergleich nach Region
        </Heading>
        <div className="rg-price-options">
          <div>
            <h3>
              {best
                ? "Was bringt der Einkauf zum Preis von " + benchmark + "?"
                : "Für einen Vergleich werden mindestens zwei Standortpreise benötigt."}
            </h3>
            {best && (
              <p>
                <span>Preis {benchmark}</span>
                <span>Aufpreis je {unit}</span>
              </p>
            )}
          </div>
          <label htmlFor="regional-quantity">Beispielmenge je Standort</label>
          <Select value={String(quantity)} onValueChange={(value) => setQuantity(Number(value))}>
            <SelectTrigger id="regional-quantity" className="branch-select-trigger">
              <SelectValue />
            </SelectTrigger>
            <SelectContent align="end" className="branch-select-menu">
              {[1, 5, 10, 20, 50, 100].map((n) => (
                <SelectItem key={n} value={String(n)}>
                  {units(n)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <div className="rg-scroll">
          <table aria-label={"Preisvergleich · " + metric.label}>
            <thead>
              <tr>
                <th>Standort</th>
                <th className="rg-price-bar">Preis je {unit}</th>
                <th>Einzelpreis</th>
                <th>Aufpreis</th>
                <th>Sparpotential</th>
              </tr>
            </thead>
            {groups.map((group) => {
              const closed = collapsed.includes(group.name);
              return (
                <tbody key={group.name}>
                  <tr className="rg-highlight">
                    <th scope="rowgroup" colSpan={4}>
                      <button
                        type="button"
                        aria-expanded={!closed}
                        onClick={() =>
                          setCollapsed(
                            closed
                              ? collapsed.filter((name) => name !== group.name)
                              : [...collapsed, group.name],
                          )
                        }
                      >
                        <ChevronDown size={16} />
                        {group.name}
                        <span>{siteCount(group.rows.length)}</span>
                      </button>
                    </th>
                    <td>
                      <b>{euro(group.saving)}</b>
                    </td>
                  </tr>
                  {!closed &&
                    group.rows.map(({ site, rate, delta, saving }) => (
                      <tr key={site.id}>
                        <th scope="row">
                          <MapPin size={16} />
                          {site.name}
                        </th>
                        <td className="rg-price-bar">
                          {rate !== null && (
                            <span className="rg-track">
                              <span style={{ width: width(best?.rate ?? rate) }} />
                              <span style={{ width: width(delta ?? 0) }} />
                            </span>
                          )}
                        </td>
                        <td data-label="Einzelpreis">
                          <strong>{rate === null ? "Preis fehlt" : priceLabel(rate)}</strong>
                        </td>
                        <td data-label="Aufpreis">
                          {delta === 0 ? (
                            <span className="rg-best">
                              <CircleCheck size={16} />
                              Bestpreis
                            </span>
                          ) : delta === null ? (
                            "–"
                          ) : (
                            priceLabel(delta)
                          )}
                        </td>
                        <td data-label="Sparpotential">
                          <strong>{priceLabel(saving)}</strong>
                        </td>
                      </tr>
                    ))}
                </tbody>
              );
            })}
          </table>
        </div>
        {missing > 0 && (
          <Note>Standorte ohne Preisangabe sind aus der Rechnung ausgenommen ({missing}).</Note>
        )}
        {!known && !missing && <Note>Keine Standorte zugeordnet.</Note>}
      </section>
      <section className="rg-panel">
        <Heading icon={Coins} note="Rechenbeispiel">
          Gemeinsamer Einkauf{known > 0 && " · " + units(quantity * known)}
        </Heading>
        <div className="rg-totals">
          <div>
            <h3>{closedMonth ? "Preise im " + monthName(closedMonth) : "Bei aktuellen Preisen"}</h3>
            <strong>{euro(current)}</strong>
            <p>{units(quantity)} je Standort</p>
          </div>
          <div>
            <h3>{best ? "Zum Preis von " + benchmark : "Zum Bestpreis"}</h3>
            <strong>{euro(target)}</strong>
            <p>
              {best && known
                ? num(quantity * known) + " × " + priceLabel(best.rate)
                : "Vergleichspreis fehlt"}
            </p>
          </div>
          <div>
            <h3>Mögliche Ersparnis</h3>
            <strong>{euro(saving)}</strong>
            <p>
              {focus || "Alle Regionen"} · {siteCount(known)} mit Preis
            </p>
          </div>
          <div>
            <h3>{best ? "Konditionen von " + benchmark + " prüfen" : "Einkaufspreise prüfen"}</h3>
            {best && <p>Gilt der Preis auch für andere Standorte?</p>}
            <Button asChild variant="outline">
              <Link to="/kennzahlen">
                {closedMonth ? "Aktuelle Standortpreise ansehen" : "Standortpreise ansehen"}{" "}
                <ArrowRight />
              </Link>
            </Button>
          </div>
        </div>
      </section>
      <Note>
        Die Beispielmenge ist frei gewählt. Verglichen wird mit dem günstigsten zugeordneten
        Standort aller Regionen. Die Ersparnis setzt gleiche Qualität, Packungsgröße und
        vergleichbare Lieferkosten voraus. Für den gemeinsamen Einkauf werden erst die Gesamtkosten
        der gewählten Standorte auf Cent gerundet. Deshalb kann die Gesamtersparnis von der Summe
        der einzeln gerundeten Regionen abweichen.
      </Note>
    </div>
  );
}
