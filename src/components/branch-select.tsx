import { useState } from "react";
import { ChevronDown } from "lucide-react";
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";

type BranchSelectProps = {
  branches: ReadonlyArray<{ id: string; name: string; city?: string | null }>;
  value: string;
  onValueChange: (id: string) => void;
  id?: string;
  ariaLabel?: string;
  describedBy?: string | undefined;
  placeholder?: string;
  emptyOption?: string;
  showCity?: boolean;
  disabled?: boolean;
};

const emptyValue = "__no_branch__";

export function BranchSelect({
  branches,
  value,
  onValueChange,
  id,
  ariaLabel,
  describedBy,
  placeholder = "Standort auswählen",
  emptyOption,
  showCity = true,
  disabled,
}: BranchSelectProps) {
  return (
    <Select
      disabled={disabled ?? false}
      value={value || (emptyOption ? emptyValue : "")}
      onValueChange={(next) => onValueChange(next === emptyValue ? "" : next)}
    >
      <SelectTrigger id={id} aria-label={ariaLabel} aria-describedby={describedBy} className="branch-select-trigger">
        <SelectValue placeholder={placeholder} />
      </SelectTrigger>
      <SelectContent className="branch-select-menu" align="start">
        {emptyOption && <SelectItem value={emptyValue}>{emptyOption}</SelectItem>}
        {branches.map((branch) => (
          <SelectItem key={branch.id} value={branch.id}>
            {branch.name}
            {showCity && branch.city ? ` · ${branch.city}` : ""}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

// The single-choice Select closes on each pick. Keep its appearance and use
// checkbox menu items for assigning several sites without reopening the menu.
export function BranchMultiSelect({
  branches, label, index, owners, names, count, onChange, disabled,
}: {
  branches: BranchSelectProps["branches"];
  label: string;
  index: number;
  owners: ReadonlyMap<string, number>;
  names: string[];
  count: number;
  onChange: (id: string, checked: boolean) => void;
  disabled: boolean;
}) {
  const [open, setOpen] = useState(false);
  const title = count === 0 ? "Standorte auswählen" : count === 1 ? "1 Standort" : count + " Standorte";
  return (
    <DropdownMenu open={open} onOpenChange={setOpen}>
      <DropdownMenuTrigger
        type="button"
        className="branch-select-trigger region-select"
        aria-label={label + " · " + title}
        disabled={disabled || !branches.length}
      >
        {title}
        <ChevronDown size={17} aria-hidden="true" />
      </DropdownMenuTrigger>
      <DropdownMenuContent className="branch-select-menu region-menu" align="end" collisionPadding={12}>
        {open && branches.map(branch => {
          const owner = owners.get(branch.id);
          const taken = owner !== undefined && owner !== index;
          return (
            <DropdownMenuCheckboxItem
              key={branch.id}
              checked={owner === index}
              disabled={taken}
              onSelect={event => event.preventDefault()}
              onCheckedChange={checked => onChange(branch.id, checked === true)}
            >
              <span>
                {branch.name}{branch.city && branch.city !== branch.name ? " · " + branch.city : ""}
                {taken && <small>Zugeordnet zu {names[owner]}</small>}
              </span>
            </DropdownMenuCheckboxItem>
          );
        })}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
