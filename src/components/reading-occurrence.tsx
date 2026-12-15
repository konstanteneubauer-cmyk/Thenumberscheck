import type { Occurrence } from "@/lib/reading-time";

export function ReadingOccurrence({
  value,
  disabled,
  onChange,
}: {
  value: Occurrence;
  disabled: boolean;
  onChange: (value: Occurrence) => void;
}) {
  return (
    <label>
      Zeitumstellung
      <select
        value={value}
        disabled={disabled}
        onChange={(e) => onChange(e.target.value as Occurrence)}
      >
        <option value="">Zeit wählen</option>
        <option value="first">Sommerzeit (UTC+2)</option>
        <option value="second">Winterzeit (UTC+1)</option>
      </select>
    </label>
  );
}
