import { createFileRoute } from "@tanstack/react-router";
import { AppShell } from "@/components/app-shell";

export const Route = createFileRoute("/uebersichten")({
  head: () => ({ meta: [
    { title: "TheNumbersCheck – Standortvergleich" },
    { name: "description", content: "Verbräuche mehrerer Standorte vergleichen." },
    { property: "og:title", content: "TheNumbersCheck – Standortvergleich" },
  ] }),
  component: Standortvergleich,
});

function Standortvergleich() {
  return (
    <AppShell>
      <header className="page-heading">
        <h1>Standortvergleich</h1>
        <p>Der Vergleich der Verbrauchswerte Ihrer Standorte ist in Vorbereitung.</p>
      </header>
    </AppShell>
  );
}
