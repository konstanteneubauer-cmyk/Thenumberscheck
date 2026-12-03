import "./company-signature.css";

export function CompanySignature({ name }: { name: string }) {
  return (
    <div className="company-signature mt-2 flex max-w-full flex-wrap items-baseline gap-x-2 border-l-2 border-gold pl-3 font-heading text-foreground">
      <strong className="min-w-0 max-w-full text-[clamp(1.5rem,2.4vw,2rem)] leading-tight [overflow-wrap:anywhere]">{name}</strong>
      <span className="text-lg font-semibold"><span aria-hidden="true" className="mr-2 text-gold">—</span>Ihr Unternehmen</span>
    </div>
  );
}
