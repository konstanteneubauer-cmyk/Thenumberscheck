import { ChevronDown, type LucideIcon } from "lucide-react";
import type { ReactNode } from "react";

export function SavingsDisclosure({
  title,
  icon: Icon,
  context,
  id,
  className = "",
  hidden,
  defaultOpen,
  children,
}: {
  title: string;
  icon: LucideIcon;
  context?: string;
  id?: string;
  className?: string;
  hidden?: boolean;
  defaultOpen?: boolean;
  children: ReactNode;
}) {
  return (
    <section className={("sp-panel " + className).trim()} aria-label={title} hidden={hidden}>
      <details className="sp-disclosure" id={id} open={defaultOpen}>
        <summary className="sp-bar">
          <h2>
            <Icon aria-hidden="true" />
            <span>{title}</span>
            {context && <small>{context}</small>}
            <ChevronDown className="sp-chevron" aria-hidden="true" />
          </h2>
        </summary>
        {children}
      </details>
    </section>
  );
}
