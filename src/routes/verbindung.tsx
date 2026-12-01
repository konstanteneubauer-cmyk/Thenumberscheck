import { createFileRoute, Link } from "@tanstack/react-router";
import { useEffect, useRef, useState } from "react";
import { Cloud, CheckCircle2, AlertTriangle } from "lucide-react";
import { AppShell } from "@/components/app-shell";
import { Button } from "@/components/ui/button";
import { checkTncCloudConnection } from "@/lib/tnc-cloud";

export const Route = createFileRoute("/verbindung")({
  head: () => ({ meta: [
    { title: "TheNumbersCheck – Cloud-Verbindung" },
    { name: "description", content: "Verbindung zum eigenen TheNumbersCheck-Dienst prüfen." },
    { property: "og:title", content: "TheNumbersCheck – Cloud-Verbindung" },
    { property: "og:description", content: "Verbindungsstatus für TheNumbersCheck." },
    { property: "og:type", content: "website" },
    { name: "twitter:card", content: "summary" },
  ] }),
  component: CloudConnection,
});

function CloudConnection() {
  const [status, setStatus] = useState<"idle" | "checking" | "connected" | "error">("idle");
  const [error, setError] = useState("");
  const request = useRef<AbortController | null>(null);
  useEffect(() => () => request.current?.abort(), []);

  const runCheck = async () => {
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    setStatus("checking");
    setError("");
    try {
      await checkTncCloudConnection(controller.signal);
      if (!controller.signal.aborted) setStatus("connected");
    } catch (reason) {
      if (!controller.signal.aborted) {
        setStatus("error");
        setError(reason instanceof Error ? reason.message : "Verbindung fehlgeschlagen.");
      }
    }
  };

  return <AppShell>
    <header className="page-heading">
      <h1>Cloud-Verbindung prüfen</h1>
      <p>Verbindung zum eigenen Supabase-Projekt – ohne Kunden- oder Testdaten zu übertragen.</p>
    </header>
    <section className="setup-card" style={{ padding: 26, maxWidth: 620 }}>
      <Cloud aria-hidden="true" size={32} />
      <h2>Supabase Free</h2>
      <p>Verbindungsprüfung zum TheNumbersCheck-Projekt.</p>
      <Button type="button" variant="gold" disabled={status === "checking"} onClick={runCheck}>
        {status === "checking" ? "Verbindung wird geprüft …" : "Verbindung testen"}
      </Button>
      {status === "connected" && <p role="status"><CheckCircle2 size={18} aria-hidden="true" /> Der Supabase-Dienst ist erreichbar.</p>}
      {status === "error" && <p role="alert"><AlertTriangle size={18} aria-hidden="true" /> Verbindung nicht bestätigt: {error}</p>}
      <p className="form-footnote">Die Anmeldung und das Speichern von Verbrauchsdaten sind noch nicht aktiviert. Die bestehenden Demo-Daten bleiben lokal gespeichert.</p>
      <p><Link to="/">Zurück zur Startseite</Link></p>
    </section>
  </AppShell>;
}
