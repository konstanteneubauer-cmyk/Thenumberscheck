import { useState } from "react";
import { Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { customItem, units, type MetricItem } from "@/lib/setup";

const emptyDraft = { itemName: "", unit: "Stück", ownUnit: "" };
type Draft = typeof emptyDraft;
type Group = MetricItem["group"];

function selectedUnit(draft: Draft) {
  return draft.unit === "__custom" ? draft.ownUnit.trim() : draft.unit;
}

function validDraft(draft: Draft) {
  const unit = selectedUnit(draft);
  return draft.itemName.trim().length >= 2 && unit.length > 0 && unit.length <= 35;
}

export function useItemDrafts() {
  const [drafts, setDrafts] = useState({ betriebsmittel: emptyDraft, zusatz: emptyDraft });

  function editor(group: Group) {
    return {
      draft: drafts[group],
      onChange: (draft: Draft) => setDrafts((prev) => ({ ...prev, [group]: draft })),
    };
  }

  function pendingItems(only?: Group) {
    const items: MetricItem[] = [];
    for (const group of ["betriebsmittel", "zusatz"] as const) {
      if (only && group !== only) continue;
      const draft = drafts[group];
      if (!draft.itemName.trim() && (draft.unit !== "__custom" || !draft.ownUnit.trim())) continue;
      if (!validDraft(draft)) return null;
      items.push(customItem(group, draft.itemName, selectedUnit(draft)));
    }
    return items;
  }

  return {
    editor,
    pendingItems,
    reset: (only?: Group) =>
      setDrafts((prev) =>
        only ? { ...prev, [only]: emptyDraft } : { betriebsmittel: emptyDraft, zusatz: emptyDraft },
      ),
  };
}

export function MetricUnitEditor({
  item,
  disabled = false,
  onChange,
}: {
  item: MetricItem;
  disabled?: boolean;
  onChange: (value: string) => void;
}) {
  // A preset like “Liter” may be just the beginning of “Literkanister”.
  const [custom, setCustom] = useState(() => !units.includes(item.unit));
  return (
    <>
      <span className="hint-control">
        <select
          className="metric-unit-select"
          aria-label={`Erfassungseinheit für ${item.name}`}
          disabled={disabled || !item.active}
          value={custom ? "__custom" : item.unit}
          onChange={(event) => {
            const value = event.currentTarget.value;
            setCustom(value === "__custom");
            onChange(value === "__custom" ? "" : value);
          }}
        >
          {units.map((unit) => (
            <option value={unit} key={unit}>
              {unit}
            </option>
          ))}
          <option value="__custom">Andere Einheit …</option>
        </select>
      </span>
      {custom && (
        <input
          className="metric-custom-unit"
          aria-label={`Eigene Einheit für ${item.name}`}
          placeholder="Einheit eingeben"
          maxLength={35}
          disabled={disabled || !item.active}
          value={item.unit}
          onChange={(event) => onChange(event.currentTarget.value)}
        />
      )}
    </>
  );
}

export function MetricItemEditor({
  draft,
  onChange,
  onAdd,
  disabled = false,
}: {
  draft: Draft;
  onChange: (draft: Draft) => void;
  onAdd: (name: string, unit: string) => void;
  disabled?: boolean;
}) {
  const { itemName, unit, ownUnit } = draft;
  const [err, setErr] = useState(false);
  return (
    <div className="add-item">
      <input
        aria-label="Neuer Artikel"
        placeholder="Eigener Artikel, z. B. Müllbeutel"
        maxLength={50}
        value={itemName}
        disabled={disabled}
        aria-invalid={err}
        onChange={(e) => {
          onChange({ ...draft, itemName: e.target.value });
          setErr(false);
        }}
      />
      <select
        aria-label="Einheit"
        value={unit}
        disabled={disabled}
        onChange={(e) => onChange({ ...draft, unit: e.target.value })}
      >
        {units.map((u) => (
          <option key={u}>{u}</option>
        ))}
        <option value="__custom">Andere …</option>
      </select>
      {unit === "__custom" && (
        <input
          aria-label="Eigene Einheit"
          placeholder="Einheit"
          maxLength={35}
          disabled={disabled}
          value={ownUnit}
          onChange={(e) => {
            onChange({ ...draft, ownUnit: e.target.value });
            setErr(false);
          }}
        />
      )}
      <Button
        type="button"
        variant="outline"
        size="sm"
        disabled={disabled}
        onClick={() => {
          if (!validDraft(draft)) {
            setErr(true);
            return;
          }
          onAdd(itemName, selectedUnit(draft));
          onChange(emptyDraft);
          setErr(false);
        }}
      >
        <Plus />
        Hinzufügen
      </Button>
      {err && <p className="field-error">Bitte Artikel und Einheit angeben.</p>}
    </div>
  );
}
