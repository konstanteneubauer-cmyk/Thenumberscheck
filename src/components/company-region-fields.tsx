import { useLayoutEffect, useMemo, useState } from "react";
import { CircleCheck, Minus, Plus } from "lucide-react";
import { BranchMultiSelect } from "@/components/branch-select";
import { canTrimBranch, trimBranchPlan, type CompanySetupState } from "@/lib/company-setup";
import {
  assignBranch,
  fitRegionPlan,
  normalizeRegions,
  regionNameError,
  regionSummary,
} from "@/lib/company-regions";
import { emptyBranch } from "@/lib/setup";

function initialCount(state: CompanySetupState) {
  const count = Math.max(state.plannedBranchCount ?? 0, state.branches.length);
  return count ? String(count) : "";
}

export function useRegionPlan(state: CompanySetupState) {
  // Older saves can have more regions than sites. Show the empty excess rows
  // in the existing removal notice, and keep them available for restoration.
  const saved = useMemo(() => fitRegionPlan(state.regions, state.branches), [state]);
  const initialRows = useMemo(() => [...saved.regions, ...saved.removed], [saved]);
  const [branchInput, setBranchInput] = useState(() => initialCount(state));
  const [pool, setPool] = useState(state.branches);
  const [rows, setRows] = useState(initialRows);
  const [regionInput, setRegionInput] = useState(() => String(saved.regions.length));

  // Refresh the plan before the user can resubmit the previous step with stale drafts.
  useLayoutEffect(() => {
    setBranchInput(initialCount(state));
    setPool(state.branches);
    setRows(initialRows);
    setRegionInput(String(saved.regions.length));
  }, [state, saved, initialRows]);

  // Keep temporarily hidden drafts and regions until the form is saved, including
  // while the user clears a number to type its replacement.
  const minimum = Math.max(1, pool.filter((branch) => !canTrimBranch(branch)).length);
  // Bound allocation while typing e.g. exponential notation into a number input.
  const maximum = Math.max(10000, state.branches.length);
  const count = Number(branchInput);
  const regionCount = Number(regionInput);
  const validCount = Number.isSafeInteger(count) && count >= minimum && count <= pool.length;
  const branches = validCount ? trimBranchPlan(pool, count) : pool;
  const validRegions =
    regionInput !== "" &&
    Number.isInteger(regionCount) &&
    regionCount >= 0 &&
    regionCount <= branches.length;
  const regions = normalizeRegions(validRegions ? rows.slice(0, regionCount) : rows, branches);
  const sites = branches.map((branch, index) => ({
    id: branch.id,
    name: branch.name.trim() || "Standort " + (index + 1) + " (geplant)",
    city: branch.city,
  }));
  const { owners, unassigned } = regionSummary(regions, sites);
  let error = regionNameError(regions);
  if (!validRegions)
    error =
      "Bitte geben Sie für die Regionalleitungen eine ganze Zahl zwischen 0 und " +
      branches.length +
      " ein.";
  if (!validCount) {
    error =
      "Bitte geben Sie mindestens " +
      minimum +
      (minimum === 1 ? " Standort" : " Standorte") +
      " als ganze Zahl an. Bereits erfasste Standorte bleiben erhalten.";
  }
  if (count > maximum)
    error = "Bitte geben Sie höchstens " + maximum.toLocaleString("de-DE") + " Standorte ein.";

  function changeBranches(value: string) {
    setBranchInput(value);
    const target = Number(value);
    if (!Number.isInteger(target) || target < minimum || target > maximum) return;
    expandRegions(regionCount, target);
    if (target <= pool.length) return;
    const extra = Array.from({ length: target - pool.length }, () => ({
      ...emptyBranch(),
      persisted: false,
    }));
    setPool([...pool, ...extra]);
  }

  function changeRegions(value: string) {
    setRegionInput(value);
    expandRegions(Number(value), branches.length);
  }

  function expandRegions(target: number, limit: number) {
    if (!Number.isInteger(target) || target > limit || target <= rows.length) return;
    const next = [...rows];
    while (next.length < target) next.push({ name: "Region " + (next.length + 1), branchIds: [] });
    setRows(next);
  }

  return {
    branchInput,
    changeBranches,
    minimum,
    maximum,
    regionInput,
    changeRegions,
    branches,
    regions,
    sites,
    owners,
    unassigned,
    error,
    removed: validRegions ? initialRows.slice(regionCount) : [],
    rename: (index: number, name: string) => {
      setRows((current) =>
        current.map((region, i) => (i === index ? { ...region, name } : region)),
      );
    },
    assign: (index: number, id: string, checked: boolean) => {
      setRows((current) => assignBranch(current, index, id, checked));
    },
  };
}

export type RegionPlan = ReturnType<typeof useRegionPlan>;

export function CountControl({
  id,
  label,
  value,
  min,
  max,
  disabled,
  onChange,
}: {
  id: string;
  label: string;
  value: string;
  min: number;
  max: number;
  disabled: boolean;
  onChange: (value: string) => void;
}) {
  const amount = Number(value);
  const invalid = !value || !Number.isInteger(amount) || amount < min || amount > max;
  const step = (by: number) =>
    onChange(String(Math.min(max, Math.max(min, Math.trunc(amount) + by))));
  return (
    <div className="org-counter">
      <button
        type="button"
        aria-label={label + " verringern"}
        disabled={disabled || amount <= min}
        onClick={() => step(-1)}
      >
        <Minus aria-hidden="true" size={17} />
      </button>
      <input
        id={id}
        type="number"
        inputMode="numeric"
        min={min}
        max={max}
        step="1"
        value={value}
        disabled={disabled}
        onChange={(event) => onChange(event.target.value)}
        aria-invalid={invalid}
      />
      <button
        type="button"
        aria-label={label + " erhöhen"}
        disabled={disabled || amount >= max}
        onClick={() => step(1)}
      >
        <Plus aria-hidden="true" size={17} />
      </button>
    </div>
  );
}

export function CompanyRegionFields({
  plan,
  disabled,
  onEdit,
}: {
  plan: RegionPlan;
  disabled: boolean;
  onEdit: () => void;
}) {
  const { regions, owners, sites, removed } = plan;
  const names = regions.map((region, i) => region.name.trim() || "Region " + (i + 1));
  const complete = owners.size === sites.length && sites.length > 0 && !plan.error;
  return (
    <>
      {regions.length > 0 && (
        <section className="region-editor" aria-label="Standorte zuordnen">
          <div className="region-progress">
            <h2>Standorte zuordnen</h2>
            <span role="status" className={complete ? "is-complete" : ""}>
              {complete && <CircleCheck size={17} aria-hidden="true" />}
              {owners.size} von {sites.length} zugeordnet
            </span>
          </div>
          <div className="region-fields region-titles" aria-hidden="true">
            <span>Name der Region</span>
            <span>Standorte auswählen</span>
          </div>
          {regions.map((region, i) => (
            <div className="region-fields" key={i}>
              <input
                aria-label={"Name der Region " + (i + 1)}
                value={region.name}
                placeholder={"Region " + (i + 1)}
                disabled={disabled}
                onChange={(event) => plan.rename(i, event.target.value)}
              />
              <BranchMultiSelect
                label={names[i]!}
                index={i}
                names={names}
                count={region.branchIds.length}
                owners={owners}
                branches={sites}
                disabled={disabled}
                onChange={(id, checked) => {
                  onEdit();
                  plan.assign(i, id, checked);
                }}
              />
            </div>
          ))}
        </section>
      )}
      {removed.length > 0 && (
        <p className="region-notice" role="status">
          Beim Speichern entfallen folgende Regionen und ihre Zuordnungen (
          {removed.map((r) => r.name).join(", ")}). Die Standorte bleiben erhalten.
        </p>
      )}
      {plan.error && (
        <p className="field-error" role="alert">
          {plan.error}
        </p>
      )}
    </>
  );
}
