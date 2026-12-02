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
      <SelectTrigger id={id} aria-label={ariaLabel} className="branch-select-trigger">
        <SelectValue placeholder="Standort auswählen" />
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
