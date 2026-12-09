import { countedUnit } from "@/lib/material-unit";
import type { Tariff, Utility, UtilityPrices } from "@/lib/utility-prices";

export function UtilityPriceFields({ utility, prices, branches, disabled, onChange }: {
  utility: Utility;
  prices: UtilityPrices | undefined;
  branches: { id: string; name: string }[];
  disabled?: boolean;
  onChange: (prices: UtilityPrices) => void;
}) {

  const title = utility === "strom" ? "Strompreis" : "Wasserpreis";
  const unit = utility === "strom" ? "€/kWh" : "€/m³";
  return <PriceFields title={title} unit={unit} branches={branches} disabled={disabled}
    value={prices?.[utility]} update={next => onChange({ ...prices, [utility]: next })} />;
}

type PriceProps = {
  branches: { id: string; name: string }[];
  disabled?: boolean | undefined;
  update: (next: Tariff) => void;
};

export function MaterialPriceFields({ item, ...props }: PriceProps & {
  item: { name: string; unit: string; tariff?: Tariff };
}) {
  return <PriceFields {...props} title="Preis" article={item.name} value={item.tariff}
    unit={"€/" + countedUnit(1, item.unit.trim())} />;
}

function PriceFields({ title, unit, value, branches, disabled, update, article }: PriceProps & {
  title: string;
  unit: string;
  value: Tariff | undefined;
  article?: string;
}) {
  const tariff = value ?? { standard: "", branches: {} };
  const label = article ? "Preis für " + article : title;
  return (
    <fieldset disabled={disabled} className="utility-prices" aria-label={label}>
      <label>{title} für alle Standorte
        <span><input aria-label={article ? label + " für alle Standorte" : undefined} inputMode="decimal" value={tariff.standard}
          onChange={event => update({ ...tariff, standard: event.target.value })} /> {unit}</span>
      </label>
      <details>
        <summary>Abweichende Standortpreise</summary>
        {branches.map(branch => (
          <label key={branch.id}>{branch.name}
            <span><input aria-label={label + " für " + branch.name} inputMode="decimal"
              placeholder={tariff.standard ? "Standard · " + tariff.standard : "Standard"}
              value={tariff.branches[branch.id] ?? ""}
              onChange={event => {
                const overrides = { ...tariff.branches };
                if (event.target.value) overrides[branch.id] = event.target.value;
                else delete overrides[branch.id];
                update({ ...tariff, branches: overrides });
              }} /> {unit}</span>
          </label>
        ))}
      </details>
    </fieldset>
  );
}
