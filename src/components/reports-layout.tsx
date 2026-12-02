import { Link } from "@tanstack/react-router";
import { ClipboardList, History } from "lucide-react";
import type { ReactNode } from "react";
import { AppShell } from "@/components/app-shell";
import { Button } from "@/components/ui/button";

export function ReportsLayout({ history = false, children }: { history?: boolean; children: ReactNode }) {
  return (
    <AppShell>
      <header className="page-heading"><h1>Meldungen</h1></header>
      <nav className="my-5 flex flex-wrap gap-2" aria-label="Meldungsansichten">
        <Button variant={history ? "outline" : "gold"} asChild>
          <Link to="/monatsmeldung"><ClipboardList aria-hidden="true" /> Monatsmeldung</Link>
        </Button>
        <Button variant={history ? "gold" : "outline"} asChild>
          <Link to="/verlauf"><History aria-hidden="true" /> Verlauf</Link>
        </Button>
      </nav>
      {children}
    </AppShell>
  );
}
