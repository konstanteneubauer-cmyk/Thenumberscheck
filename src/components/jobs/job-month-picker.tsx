import { useState } from "react";
import { Check, ChevronDown, ChevronLeft, ChevronRight } from "lucide-react";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { monthName } from "@/lib/site-comparison";

const monthFormat = new Intl.DateTimeFormat("de-DE", { month: "long", timeZone: "UTC" });
const months = Array.from({ length: 12 }, (_, index) => ({
  id: String(index + 1).padStart(2, "0"),
  name: monthFormat.format(new Date(Date.UTC(2000, index, 1))),
}));

export function JobMonthPicker({
  month,
  first,
  onChange,
}: {
  month: string;
  first: string;
  onChange: (month: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [year, setYear] = useState(month.slice(0, 4));
  const firstYear = Number(first.slice(0, 4));
  const validYear = /^\d{4}$/.test(year) && Number(year) >= firstYear;
  const navYear = Number(validYear ? year : month.slice(0, 4));

  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        if (next) setYear(month.slice(0, 4));
        setOpen(next);
      }}
    >
      <PopoverTrigger asChild>
        <button
          type="button"
          className="branch-select-trigger jobs-month-trigger"
          aria-label={"Einsatzmonat auswählen · " + monthName(month)}
        >
          {monthName(month)} <ChevronDown size={16} aria-hidden="true" />
        </button>
      </PopoverTrigger>
      <PopoverContent
        align="start"
        className="branch-select-menu jobs-month-menu"
        aria-label="Einsatzmonat auswählen"
      >
        <div className="jobs-year-nav">
          <button
            type="button"
            disabled={navYear <= firstYear}
            aria-label={"Vorheriges Jahr · " + (navYear - 1)}
            onClick={() => setYear(String(navYear - 1))}
          >
            <ChevronLeft size={16} aria-hidden="true" />
            {navYear > firstYear && navYear - 1}
          </button>
          <input
            type="number"
            aria-label="Jahr"
            min={firstYear}
            max={9999}
            value={year}
            onChange={(event) => setYear(event.target.value)}
          />
          <button
            type="button"
            disabled={navYear >= 9999}
            aria-label={"Nächstes Jahr · " + (navYear + 1)}
            onClick={() => setYear(String(navYear + 1))}
          >
            {navYear < 9999 && navYear + 1}
            <ChevronRight size={16} aria-hidden="true" />
          </button>
        </div>
        <div className="jobs-month-options">
          {months.map(({ id, name }) => {
            const value = year + "-" + id;
            return (
              <button
                key={id}
                type="button"
                aria-label={name + " " + year}
                aria-pressed={value === month}
                disabled={!validYear || value < first}
                onClick={() => {
                  onChange(value);
                  setOpen(false);
                }}
              >
                {name}
                {value === month && <Check size={14} aria-hidden="true" />}
              </button>
            );
          })}
        </div>
        <p>Auftragshistorie ab {monthName(first)}</p>
      </PopoverContent>
    </Popover>
  );
}
