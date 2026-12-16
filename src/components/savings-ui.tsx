import { useEffect, useRef, useState, type ReactNode } from "react";
import * as Popover from "@radix-ui/react-popover";
import { ChevronRight, type LucideIcon } from "lucide-react";
import { operand } from "@/lib/calculation-format";
import { MouseHint } from "@/components/ui/tooltip";
export const euro = (n: number | null) =>
  n === null ? "–" : n.toLocaleString("de-DE", { style: "currency", currency: "EUR" });
export const num = (n: number | null, digits = 2) =>
  n === null
    ? "–"
    : n !== 0 && Math.abs(n) < 10 ** -digits
      ? operand(n)
      : n.toLocaleString("de-DE", { maximumFractionDigits: digits });
export { dateLabel } from "@/lib/calculation-format";
function LinkedHint({
  title,
  trigger,
  content,
}: {
  title: string;
  trigger: ReactNode;
  content: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const pinned = useRef(false);
  const cancel = () => clearTimeout(timer.current);
  useEffect(() => () => clearTimeout(timer.current), []);
  const leave = () => {
    cancel();
    if (!pinned.current) timer.current = setTimeout(() => setOpen(false), 260);
  };
  return (
    <Popover.Root
      open={open}
      onOpenChange={(next) => {
        cancel();
        pinned.current = next;
        setOpen(next);
      }}
    >
      <Popover.Trigger asChild>
        <button
          type="button"
          className="sp-value"
          aria-label={title + " · " + trigger}
          onPointerEnter={(e) => {
            if (e.pointerType === "mouse") {
              cancel();
              timer.current = setTimeout(() => setOpen(true), 220);
            }
          }}
          onPointerLeave={leave}
        >
          {trigger}
        </button>
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content
          className="tnc-tooltip z-50"
          aria-label={title}
          side="bottom"
          sideOffset={7}
          collisionPadding={12}
          onOpenAutoFocus={(e) => {
            if (!pinned.current) e.preventDefault();
          }}
          onPointerEnter={cancel}
          onPointerLeave={leave}
          onFocusCapture={() => {
            cancel();
            pinned.current = true;
          }}
          onClick={(e) => {
            if ((e.target as HTMLElement).closest("a")) {
              cancel();
              pinned.current = false;
              setOpen(false);
            }
          }}
          onCloseAutoFocus={(e) => e.preventDefault()}
        >
          {content}
          <Popover.Arrow className="tnc-tooltip-arrow" width={16} height={8} />
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}
export function Calculation({
  title,
  children,
  formula,
  caption,
  linked,
}: {
  title: string;
  children: ReactNode;
  formula: ReactNode;
  caption?: string;
  linked?: boolean;
}) {
  const content = (
    <div className="comparison-calculation sp-calculation">
      <h3>{title}</h3>
      <section>{formula}</section>
      <footer>
        {caption ?? "Ergebnis"}
        <strong>{children}</strong>
      </footer>
    </div>
  );
  if (linked) return <LinkedHint title={title} trigger={children} content={content} />;
  return (
    <MouseHint content={content} toggleOnPress>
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
  linked,
}: {
  title: string;
  value: string;
  note: string;
  formula: ReactNode;
  icon?: LucideIcon;
  linked?: boolean;
}) {
  return (
    <div>
      <b>
        {Icon && <Icon />}
        {title}
      </b>
      <strong>
        {formula === false ? (
          value
        ) : (
          <Calculation title={title} formula={formula} linked={!!linked}>
            {value}
          </Calculation>
        )}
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
