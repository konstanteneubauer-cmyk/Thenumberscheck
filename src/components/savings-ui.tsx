import type { ReactNode } from "react";
import { ChevronRight, type LucideIcon } from "lucide-react";
import { MouseHint } from "@/components/ui/tooltip";
export const euro = (n: number | null) =>
  n === null ? "–" : n.toLocaleString("de-DE", { style: "currency", currency: "EUR" });
export const num = (n: number | null, digits = 2) =>
  n === null ? "–" : n.toLocaleString("de-DE", { maximumFractionDigits: digits });
export const dateLabel = (date: string) => date.split("-").reverse().join(".");
export function Calculation({
  title,
  children,
  formula,
  caption,
}: {
  title: string;
  children: ReactNode;
  formula: ReactNode;
  caption?: string;
}) {
  return (
    <MouseHint
      content={
        <div className="comparison-calculation">
          <h3>{title}</h3>
          <section>{formula}</section>
          <footer>
            {caption ?? "Ergebnis"}
            <strong>{children}</strong>
          </footer>
        </div>
      }
    >
      <span className="sp-value">{children}</span>
    </MouseHint>
  );
}
export function Stat({
  title,
  value,
  note,
  formula,
  icon: Icon,
}: {
  title: string;
  value: string;
  note: string;
  formula: ReactNode;
  icon?: LucideIcon;
}) {
  return (
    <div>
      <b>
        {Icon && <Icon />}
        {title}
      </b>
      <strong>
        <Calculation title={title} formula={formula}>
          {value}
        </Calculation>
      </strong>
      <small>{note}</small>
    </div>
  );
}
export function Advice({
  icon: Icon,
  title,
  info,
  result,
  caption,
  children,
}: {
  icon: LucideIcon;
  title: string;
  info: ReactNode;
  result: string;
  caption: string;
  children: ReactNode;
}) {
  return (
    <details className="sp-advice">
      <summary>
        <Icon />
        <span>
          <b>{title}</b>
          <small>{info}</small>
        </span>
        <span>
          <Calculation title={title} formula={children}>
            {result}
          </Calculation>
          <small>{caption}</small>
        </span>
        <ChevronRight />
      </summary>
      <div>{children}</div>
    </details>
  );
}
