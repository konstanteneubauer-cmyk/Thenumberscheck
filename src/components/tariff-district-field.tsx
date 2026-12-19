import { useEffect, useId, useRef, useState } from "react";
import { BranchSelect } from "./branch-select";
import { postalPlaces } from "@/lib/postal-codes";
import { districtOptions, sameDistrict, type TariffDistrict } from "@/lib/verivox-district";

export type SaveDistrict = (district: TariffDistrict, expected?: TariffDistrict) => Promise<void>;
export function TariffDistrictField({
  postalCode,
  sitePostalCode,
  selected,
  saved,
  choose,
  save,
}: {
  postalCode: string;
  sitePostalCode: string;
  selected: TariffDistrict | undefined;
  saved: TariffDistrict | undefined;
  choose: (district: TariffDistrict) => void;
  save: SaveDistrict | undefined;
}) {
  const known = districtOptions(postalCode);
  const options = known.length
    ? [...known]
    : postalPlaces(postalCode).map((name) => ({ name, id: "" }));
  // Keep previously saved comparison IDs, including places outside the built-in lists.
  if (
    selected &&
    !options.some((option) => option.id === selected.id && option.name === selected.name)
  ) {
    const index = options.findIndex(
      (option) => option.name === selected.name || (!!selected.id && option.id === selected.id),
    );
    if (index >= 0) options[index] = selected;
    else options.unshift(selected);
  }
  const keyOf = (place: Pick<TariffDistrict, "id" | "name">) => place.id || place.name;
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const busy = useRef(false);
  const [saving, setSaving] = useState(false);
  const [lastSaved, setLastSaved] = useState<TariffDistrict>();
  const [error, setError] = useState("");
  const hintId = useId();
  const validPostalCode = /^\d{5}$/.test(postalCode);
  const needsChoice = !selected && options.length > 0 && !saving;
  const isSaved =
    !!selected && (sameDistrict(selected, saved) || sameDistrict(selected, lastSaved));
  const status = saving
    ? "Wird gespeichert …"
    : error ||
      (needsChoice
        ? "Bitte auswählen"
        : isSaved
          ? "Ortsteil für diesen Standort gespeichert."
          : "");

  async function pick(key: string) {
    const option = options.find((item) => keyOf(item) === key);
    if (!option || busy.current) return;
    const next = { ...option, postalCode, sitePostalCode };
    setError("");
    if (!save) {
      choose(next);
      return;
    }
    busy.current = true;
    setSaving(true);
    try {
      await save(next, saved);
      if (!mounted.current) return;
      choose(next);
      setLastSaved(next);
    } catch (reason) {
      setError(
        reason instanceof Error
          ? reason.message
          : "Speichern fehlgeschlagen. Bitte erneut auswählen.",
      );
    } finally {
      busy.current = false;
      setSaving(false);
    }
  }

  return (
    <div className="tariff-district">
      <div className="tariff-field">
        <label htmlFor="tariff-place">Ort / Ortsteil</label>
        <BranchSelect
          id="tariff-place"
          placeholder={
            validPostalCode && !options.length ? "Auswahl bei Verivox" : "Ortsteil auswählen"
          }
          describedBy={status ? hintId : undefined}
          branches={options.map((place) => ({ id: keyOf(place), name: place.name }))}
          value={selected ? keyOf(selected) : ""}
          disabled={saving || !options.length}
          onValueChange={pick}
        />
      </div>
      {status && (
        <small
          id={hintId}
          role="status"
          className={needsChoice || error ? "tariff-district-hint" : undefined}
        >
          {status}
        </small>
      )}
    </div>
  );
}
