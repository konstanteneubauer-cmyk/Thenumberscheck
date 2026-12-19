import { useId, useRef, useState } from "react";
import { BranchSelect } from "./branch-select";
import { Button } from "./ui/button";
import { Input } from "./ui/input";
import {
  districtIdFromResult,
  districtOptions,
  sameDistrict,
  type TariffDistrict,
} from "@/lib/verivox-district";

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
  const options = districtOptions(postalCode);
  const [editing, setEditing] = useState(false);
  const [link, setLink] = useState("");
  const [name, setName] = useState("");
  const [message, setMessage] = useState("");
  const busy = useRef(false);
  const [saving, setSaving] = useState(false);
  const validPostalCode = /^\d{5}$/.test(postalCode);
  const hintId = useId();
  const showChoiceHint = validPostalCode && !selected && !editing;
  function pick(id: string, label: string) {
    setMessage("");
    choose({ postalCode, sitePostalCode, id, name: label });
  }
  async function persist() {
    if (!selected || !save || busy.current) return;
    busy.current = true;
    setSaving(true);
    try {
      await save(selected, saved);
      setMessage("Ortsteil für diesen Standort gespeichert.");
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Speichern fehlgeschlagen.");
    } finally {
      busy.current = false;
      setSaving(false);
    }
  }
  return (
    <div className="tariff-district">
      {options.length ? (
        <div className="tariff-field">
          <label htmlFor="tariff-place">Ort / Ortsteil</label>
          <BranchSelect
            id="tariff-place"
            placeholder="Ortsteil auswählen"
            describedBy={showChoiceHint ? hintId : undefined}
            branches={options}
            disabled={saving}
            value={selected?.id ?? ""}
            onValueChange={(id) => {
              const option = options.find((o) => o.id === id);
              if (option) pick(option.id, option.name);
            }}
          />
        </div>
      ) : (
        <div className="tariff-field">
          <span>Ort / Ortsteil</span>
          {selected && <strong>{selected.name}</strong>}
          <button
            type="button"
            className="sp-hint-link"
            disabled={!validPostalCode || saving}
            aria-expanded={editing}
            aria-describedby={showChoiceHint ? hintId : undefined}
            onClick={() => {
              setEditing(!editing);
              setMessage("");
            }}
          >
            {editing ? "Eingabe schließen" : selected ? "Ortsteil ändern" : "Ortsteil hinterlegen"}
          </button>
        </div>
      )}
      {showChoiceHint && (
        <small id={hintId} className="tariff-district-hint">Bitte auswählen</small>
      )}
      {editing && (
        <div className="tariff-field">
          <small>
            Wählen Sie den Ort einmal im Verivox-Vergleich aus und klicken Sie dort auf
            „Übernehmen“. Kopieren Sie anschließend die Adresse aus der Browserzeile hierher.
          </small>
          <label>
            Ortsteil für diesen Standort
            <Input maxLength={100} value={name} onChange={(e) => setName(e.target.value)} />
          </label>
          <label>
            Verivox-Ergebnislink
            <Input
              type="url"
              maxLength={16000}
              value={link}
              onChange={(e) => setLink(e.target.value)}
            />
          </label>
          <Button
            variant="gold"
            type="button"
            disabled={!name.trim() || !link.trim()}
            onClick={() => {
              const id = districtIdFromResult(link, postalCode);
              if (!id) {
                setMessage(
                  "Bitte einen Gewerbestrom-Ergebnislink mit ausgewähltem Ortsteil für diese PLZ einfügen.",
                );
                return;
              }
              pick(id, name.trim());
              setLink("");
              setName("");
              setEditing(false);
            }}
          >
            Ortsteil übernehmen
          </Button>
        </div>
      )}
      {save && selected && !sameDistrict(saved, selected) && !editing && (
        <Button variant="gold" type="button" disabled={saving} onClick={persist}>
          {saving ? "Wird gespeichert …" : "Ortsteil speichern"}
        </Button>
      )}
      {message && <small role="status">{message}</small>}
    </div>
  );
}
