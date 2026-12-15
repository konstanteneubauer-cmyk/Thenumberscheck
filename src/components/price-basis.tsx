// The tariff is stored per site and unit, not per calendar month.
export function PriceBasis() {
  return (
    <p className="text-sm text-muted-foreground">
      Auch für frühere Monate gelten im Vergleich die aktuell hinterlegten Preise je Einheit.
    </p>
  );
}
