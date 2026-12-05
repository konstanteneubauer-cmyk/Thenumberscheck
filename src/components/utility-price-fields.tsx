import type { Utility, UtilityPrices } from "@/lib/utility-prices";

export function UtilityPriceFields({ utility, prices, branches, disabled, onChange }: {
  utility: Utility;
  prices: UtilityPrices | undefined;
  branches: { id: string; name: string }[];
  disabled?: boolean;
  onChange: (prices: UtilityPrices) => void;
}) {
  const tariff = prices?.[utility] ?? { standard: "", branches: {} };
  const title = utility === "strom" ? "Strompreis" : "Wasserpreis";
  const unit = utility === "strom" ? "€/kWh" : "€/m³";
  const update = (next: typeof tariff) => onChange({ ...prices, [utility]: next });
  return (
    <fieldset disabled={disabled} className="utility-prices">
      <label>{title} für alle Standorte
        <span><input inputMode="decimal" value={tariff.standard}
          onChange={event => update({ ...tariff, standard: event.target.value })} /> {unit}</span>
      </label>
      <details>
        <summary>Abweichende Standortpreise</summary>
        {branches.map(branch => (
          <label key={branch.id}>{branch.name}
            <span><input aria-label={title + " für " + branch.name} inputMode="decimal"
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
