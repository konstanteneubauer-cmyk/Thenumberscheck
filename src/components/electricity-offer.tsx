import { TariffDistrictField, type SaveDistrict } from "./tariff-district-field";
import {
  districtOptions,
  sameDistrict,
  type TariffDistrict,
  type TariffDistricts,
} from "@/lib/verivox-district";
import { OfferScreenshotImport } from "./offer-screenshot-import";
import { useMemo, useState } from "react";
import { resolvedPostalCode } from "@/lib/postal-codes";
import { useQuery } from "@tanstack/react-query";
import { Calculator, ExternalLink, Zap } from "lucide-react";
import { BranchSelect } from "@/components/branch-select";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { dateLabel } from "@/lib/calculation-format";
import {
  annualElectricity,
  compareElectricityOffer,
  offerNumber,
  type OfferInputs,
} from "@/lib/electricity-offer";
import { decimalProduct } from "@/lib/decimal-quantity";
import type { Sample } from "@/lib/site-comparison";
import { loadComparisonReadings } from "@/lib/site-comparison-data";
import { priceNumber, sitePrice, type UtilityPrices } from "@/lib/utility-prices";
import partner from "@/lib/verivox-partner.json";
import { euro, num } from "./savings-ui";

type VerivoxProps = typeof partner & {
  postalCode?: string;
  annualKWh?: number | null;
  district?: TariffDistrict | undefined;
};
export function VerivoxComparison({
  partnerLink,
  iframeSrc,
  postalCode = "",
  annualKWh,
  district,
}: VerivoxProps) {
  const [open, setOpen] = useState(false);
  const usage = Math.round(annualKWh ?? 0);
  const hasPostalCode = /^\d{5}$/.test(postalCode);
  const hasUsage = usage > 0 && Number.isSafeInteger(usage);
  const parameters = new URLSearchParams({
    plz: postalCode,
    usage: String(usage),
    profile: "G0",
    product: "electricity",
  });
  const place = district?.postalCode === postalCode ? district : undefined;
  if (place?.id) parameters.set("plocation", place.id);
  parameters.set("sorting", "TotalCostRecommendations");
  parameters.set("direction", "Ascending");
  const needsPlace = districtOptions(postalCode).length > 0 && !place?.id;
  const href =
    partnerLink ||
    (hasPostalCode && hasUsage && !needsPlace
      ? "https://www.verivox.de/stromvergleich/vergleich/#/?" + parameters
      : undefined);
  const missing = [
    !hasPostalCode && "eine fünfstellige PLZ",
    needsPlace && "den Ortsteil",
    !hasUsage && "einen positiven Jahresverbrauch in kWh",
  ]
    .filter(Boolean)
    .join(" und ");
  return (
    <div className="tariff-partner">
      <h3>Gewerbestrom bei Verivox vergleichen</h3>
      {!partnerLink && (
        <small>
          {href
            ? `Verivox öffnet den Vergleich für ${[postalCode, place?.name].filter(Boolean).join(" ")} mit ${num(usage, 0)} kWh/Jahr. Unter „Ihre ermittelten Ergebnisse“ steht der günstigste Tarif zuerst. Darüber können Anzeigen erscheinen.`
            : `Bitte oben ${missing} angeben.`}
          {href && !place?.id && " Verivox kann den Ortsteil nochmals abfragen."}
        </small>
      )}
      <div className="tariff-actions">
        {href ? (
          <Button variant="gold" asChild>
            <a
              href={href}
              rel={partnerLink ? "sponsored noopener noreferrer" : "noopener noreferrer"}
              target="_blank"
            >
              Verivox öffnen <ExternalLink aria-hidden="true" />
            </a>
          </Button>
        ) : (
          <Button variant="gold" type="button" disabled>
            Verivox öffnen <ExternalLink aria-hidden="true" />
          </Button>
        )}
        {iframeSrc && (
          <Button variant="gold" aria-expanded={open} onClick={() => setOpen(!open)}>
            {open ? "Verivox-Rechner schließen" : "Verivox-Rechner hier laden"}
          </Button>
        )}
      </div>
      {(partnerLink || iframeSrc) && (
        <small>Anzeige · TNC kann bei einem vermittelten Vertrag eine Provision erhalten.</small>
      )}
      {iframeSrc && (
        <small>Beim Laden des Rechners wird eine Verbindung zu Verivox hergestellt.</small>
      )}
      {open && iframeSrc && (
        <iframe
          src={iframeSrc}
          title="Verivox-Gewerbestromvergleich"
          referrerPolicy="strict-origin-when-cross-origin"
        />
      )}
    </div>
  );
}

function BranchOffers({
  kWh,
  oldRate,
  postalCode,
  formOpen,
  toggleForm,
  savedDistrict,
  saveDistrict,
}: {
  kWh: number | undefined;
  oldRate: string;
  postalCode: string;
  formOpen: boolean;
  toggleForm: () => void;
  savedDistrict: TariffDistrict | undefined;
  saveDistrict: SaveDistrict | undefined;
}) {
  const [enteredPostalCode, setEnteredPostalCode] = useState<string>();
  const saved = savedDistrict?.sitePostalCode === postalCode ? savedDistrict : undefined;
  const comparisonPostalCode = enteredPostalCode ?? saved?.postalCode ?? postalCode;
  const [choice, setChoice] = useState<{
    value: TariffDistrict;
    previous: TariffDistrict | undefined;
  }>();
  const pending = choice && sameDistrict(choice.previous, savedDistrict) ? choice.value : undefined;
  const district = [pending, saved].find(
    (d) => d && d.postalCode === comparisonPostalCode && d.sitePostalCode === postalCode,
  );
  const [draft, setDraft] = useState<Partial<OfferInputs>>({});
  const data = {
    usage: kWh?.toString() ?? "",
    oldRate,
    oldBase: "",
    newRate: "",
    newBase: "",
    bonus: "",
    ...draft,
  };
  const result = compareElectricityOffer(data);
  const field = (name: keyof OfferInputs, label: string) => {
    const raw = data[name];
    const invalid = !!raw.trim() && offerNumber(name, raw) === null;
    return (
      <label className="tariff-field">
        {label}
        <Input
          inputMode="decimal"
          value={raw}
          aria-invalid={invalid}
          onChange={(e) => setDraft({ ...draft, [name]: e.target.value })}
        />
        {invalid && <small>Bitte eine gültige Zahl ab 0 eingeben.</small>}
      </label>
    );
  };
  return (
    <>
      <div className="tariff-columns tariff-comparison-inputs">
        <label className="tariff-field">
          PLZ für den Vergleich
          <Input
            inputMode="numeric"
            maxLength={5}
            value={comparisonPostalCode}
            onChange={(event) => setEnteredPostalCode(event.target.value)}
          />
        </label>
        <TariffDistrictField
          key={comparisonPostalCode}
          postalCode={comparisonPostalCode}
          sitePostalCode={postalCode}
          selected={district}
          saved={savedDistrict}
          choose={(value) => setChoice({ value, previous: savedDistrict })}
          save={saveDistrict}
        />
        {field("usage", "Jahresverbrauch (kWh)")}
      </div>
      {draft.usage !== undefined && kWh !== undefined && (
        <button
          type="button"
          className="sp-hint-link"
          onClick={() => setDraft(({ usage: _usage, ...rest }) => rest)}
        >
          Verbrauch aus Ablesungen übernehmen
        </button>
      )}
      <VerivoxComparison
        {...partner}
        district={district}
        postalCode={comparisonPostalCode}
        annualKWh={offerNumber("usage", data.usage)}
      />
      <Button variant="gold" aria-expanded={formOpen} onClick={toggleForm}>
        <Calculator aria-hidden="true" /> Eigenes Angebot berechnen
      </Button>
      <div hidden={!formOpen}>
        <section className="tariff-form" aria-label="Eigenes Angebot">
          <p>
            Übernehmen Sie die Preise aus Ihrem Vertrag und Ihrem persönlichen Angebot. Geben Sie
            alle Beträge einheitlich netto oder brutto an.
          </p>
          {formOpen && (
            <OfferScreenshotImport
              apply={(offer) => setDraft((previous) => ({ ...previous, ...offer }))}
            />
          )}
          <div className="tariff-columns">
            <fieldset>
              <legend>Bisheriger Vertrag</legend>
              {field("oldRate", "Bisheriger Arbeitspreis (ct/kWh)")}
              {field("oldBase", "Bisheriger Grundpreis (€/Jahr)")}
            </fieldset>
            <fieldset>
              <legend>Neues Angebot</legend>
              {field("newRate", "Neuer Arbeitspreis (ct/kWh)")}
              {field("newBase", "Neuer Grundpreis (€/Jahr)")}
              {field("bonus", "Zugesagter Wechselbonus (€ einmalig, optional)")}
            </fieldset>
          </div>
          <div aria-live="polite">
            {result ? (
              <dl className="tariff-results">
                <div>
                  <dt>{result.annual < 0 ? "Jährliche Mehrkosten" : "Jährliche Ersparnis"}</dt>
                  <dd>{euro(Math.abs(result.annual))}</dd>
                </div>
                <div>
                  <dt>Einmaliger Wechselbonus</dt>
                  <dd>{euro(result.bonus)}</dd>
                </div>
                <div>
                  <dt>{result.firstYear < 0 ? "Mehrkosten" : "Vorteil"} im ersten Jahr</dt>
                  <dd>{euro(Math.abs(result.firstYear))}</dd>
                </div>
              </dl>
            ) : (
              <p>
                Für den Vergleich werden Jahresverbrauch, beide Arbeitspreise und beide Grundpreise
                benötigt. Entfällt ein Grundpreis, tragen Sie 0 ein.
              </p>
            )}
          </div>
        </section>
      </div>
    </>
  );
}

export function ElectricityOffer({
  company,
  user,
  sites,
  prices,
  today,
  currentReadings,
  districts,
  onSaveDistrict,
}: {
  company: string;
  user: string;
  sites: { id: string; name: string; city?: string | null; postalCode?: string }[];
  prices: UtilityPrices | undefined;
  today: string;
  currentReadings: Sample[] | undefined;
  districts?: TariffDistricts | undefined;
  onSaveDistrict?:
    | ((site: string, district: TariffDistrict, expected?: TariffDistrict) => Promise<void>)
    | undefined;
}) {
  const [selected, setSelected] = useState("");
  const branch = sites.find((site) => site.id === selected) ?? sites[0];
  const [formOpen, setFormOpen] = useState(false);
  const month = today.slice(0, 7);
  const readings = useQuery({
    // If the rest of the page shows an older range, get current consumption separately.
    queryKey: ["comparison-readings", user, company, month, "strom", true],
    queryFn: ({ signal }) => loadComparisonReadings(company, month, "strom", signal, true),
    enabled: !!branch && currentReadings === undefined,
    refetchInterval: 15_000,
  });
  const samples = currentReadings ?? (readings.isError ? undefined : readings.data);
  const annual = useMemo(
    () => branch && samples && annualElectricity(samples, branch.id, today),
    [branch, samples, today],
  );
  if (!branch) return null;
  const rate = priceNumber(sitePrice(prices, "strom", branch.id));
  const oldRate = rate === null ? "" : String(decimalProduct(rate, 100)).replace(".", ",");
  return (
    <section className="sp-panel tariff-panel" aria-label="Stromtarif prüfen">
      <div className="sp-bar">
        <Zap aria-hidden="true" />
        <h2>Stromtarif prüfen</h2>
      </div>
      <div className="sp-body">
        <div className="tariff-location">
          <div>
            <label htmlFor="tariff-branch">Standort</label>
            <BranchSelect
              id="tariff-branch"
              branches={sites}
              value={branch.id}
              onValueChange={setSelected}
            />
          </div>
          <div>
            <b>Jahresverbrauch</b>
            {annual ? (
              <>
                <strong>{num(annual.kWh, 0)} kWh</strong>
                <small>
                  {annual.estimated ? "Hochrechnung aus Ablesungen" : "Aus Ablesungen"} vom{" "}
                  {dateLabel(annual.from)} bis {dateLabel(annual.to)}
                </small>
              </>
            ) : (
              <small>
                {!samples && readings.isFetching
                  ? "Ablesungen werden geladen …"
                  : "Bitte den Jahresverbrauch aus der Stromrechnung eintragen."}
              </small>
            )}
          </div>
        </div>
        <BranchOffers
          key={branch.id}
          savedDistrict={districts?.[branch.id]}
          saveDistrict={
            onSaveDistrict
              ? (district, expected) => onSaveDistrict(branch.id, district, expected)
              : undefined
          }
          kWh={annual?.kWh}
          oldRate={oldRate}
          postalCode={resolvedPostalCode(branch.city ?? "", branch.postalCode)}
          formOpen={formOpen}
          toggleForm={() => setFormOpen(!formOpen)}
        />
      </div>
    </section>
  );
}
