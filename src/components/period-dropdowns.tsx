import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "./ui/select";

const monthNames = new Intl.DateTimeFormat("de-DE", { month: "long", timeZone: "UTC" });

export function PeriodDropdowns({ periods, month, year, allowAll = false, allowAllMonths = allowAll, onChange }: {
  periods: string[];
  month: string;
  year: string;
  allowAll?: boolean;
  allowAllMonths?: boolean;
  onChange: (month: string, year: string) => void;
}) {
  const years = [...new Set(periods.map(period => period.slice(0, 4)))].sort().reverse();
  const monthsFor = (y: string) => [...new Set(periods
    .filter(period => y === "all" || period.startsWith(y + "-"))
    .map(period => period.slice(5)))].sort().reverse();

  return <>
    <Select value={month} onValueChange={m => onChange(m, year)}>
      <SelectTrigger aria-label="Monat" className="branch-select-trigger"><SelectValue /></SelectTrigger>
      <SelectContent align="start" className="branch-select-menu">
        {allowAllMonths && <SelectItem value="all">Alle Monate</SelectItem>}
        {monthsFor(year).map(m => <SelectItem key={m} value={m}>
          {monthNames.format(new Date(Date.UTC(2000, Number(m) - 1, 1)))}
        </SelectItem>)}
      </SelectContent>
    </Select>
    <Select value={year} onValueChange={y => {
      const available = monthsFor(y);
      onChange(month === "all" || available.includes(month) ? month : allowAll ? "all" : available[0]!, y);
    }}>
      <SelectTrigger aria-label="Jahr" className="branch-select-trigger"><SelectValue /></SelectTrigger>
      <SelectContent align="start" className="branch-select-menu">
        {allowAll && <SelectItem value="all">Alle Jahre</SelectItem>}
        {years.map(y => <SelectItem key={y} value={y}>{y}</SelectItem>)}
      </SelectContent>
    </Select>
  </>;
}
