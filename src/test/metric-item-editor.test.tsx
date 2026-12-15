import { Toaster } from "@/components/ui/sonner";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, waitFor } from "@testing-library/react";
import { useState, type ReactNode } from "react";
import { afterEach, expect, it, vi } from "vitest";
import { CompanySetupWizard } from "@/components/company-setup-wizard";
import { resolveInitialCompanySetup } from "@/lib/company-setup";
import { loadComparisonSettings } from "@/lib/site-comparison-data";

const { from } = vi.hoisted(() => ({ from: vi.fn() }));
vi.mock("@/integrations/supabase/client", () => ({ supabase: { from } }));
vi.mock("@/components/app-shell", () => ({
  AppShell: ({ children }: { children: ReactNode }) => children,
  SetupProgress: () => null,
}));
vi.mock("@tanstack/react-router", () => ({
  Link: ({ children }: { children: ReactNode }) => children,
}));
afterEach(cleanup);

it("saves pending and confirmed materials with their chosen units and loads them without readings", async () => {
  const company = { id: "c", name: "Test" };
  const state = resolveInitialCompanySetup(company, null, [], []);
  state.industry = "Restaurant / Gastronomie";
  state.setupCompleted = true;
  state.metrics = {
    industry: state.industry,
    groups: { strom: true, wasser: true, betriebsmittel: true, zusatz: true },
    items: [],
  };
  const materials: Record<string, unknown>[] = [];
  let setup: Record<string, unknown> = {};
  let revision = 0;
  from.mockImplementation((table: string) => {
    const query = {
      select: () => query,
      eq: () => query,
      order: () => query,
      update(row: Record<string, unknown>) {
        if (table === "company_setup") setup = { ...setup, ...row, updated_at: String(++revision) };
        return query;
      },
      insert(item: Record<string, unknown>) {
        if (table === "company_setup") setup = { ...item, updated_at: String(++revision) };
        else materials.push({ ...item, id: "m" + materials.length });
        return query;
      },
      single: () => ({ data: table === "companies" ? company : materials.at(-1) }),
      maybeSingle: () => ({ data: revision ? setup : null }),
      limit: () => ({ data: [] }),
      data: table === "materials" ? materials : [],
    };
    return query;
  });
  const complete = vi.fn();
  const changed = vi.fn();
  function Editor() {
    const [current, setCurrent] = useState(state);
    return (
      <CompanySetupWizard
        state={current}
        initialStep={3}
        onCompleted={complete}
        onStateChange={(next) => {
          changed(next);
          setCurrent(next);
        }}
        onSignOut={vi.fn()}
      />
    );
  }
  const page = render(
    <QueryClientProvider client={new QueryClient()}>
      <Toaster />
      <Editor />
    </QueryClientProvider>,
  );
  const names = page.getAllByLabelText("Neuer Artikel");
  const units = page.getAllByLabelText("Einheit");
  const change = (field: HTMLElement, value: string) =>
    fireEvent.change(field, { target: { value } });
  change(names[0]!, "Papp-Untersetzer");
  change(units[0]!, "Stück");
  fireEvent.click(page.getAllByText("Hinzufügen")[0]!);
  const price = page.getByLabelText("Preis für Papp-Untersetzer für alle Standorte");
  change(price, "0,05");
  change(names[0]!, "Handseife");
  change(units[0]!, "Kartons");
  change(names[1]!, "Nachfüllseife");
  change(units[1]!, "__custom");
  fireEvent.click(page.getByRole("button", { name: "Alle Änderungen speichern" }));
  expect(materials).toHaveLength(0);
  expect(page.queryByText("Gespeichert")).toBeNull();
  expect(changed).not.toHaveBeenCalled();
  change(page.getByLabelText("Eigene Einheit"), "Spender");
  fireEvent.click(page.getByRole("button", { name: "Alle Änderungen speichern" }));
  await waitFor(() => expect(page.getByText("Gespeichert")).toBeVisible());
  expect(changed).toHaveBeenCalledOnce();
  expect(complete).not.toHaveBeenCalled();
  expect(price).toBeInTheDocument();
  expect(price).toHaveValue("0,05");
  expect(names[0]).toHaveValue("");
  expect(names[1]).toHaveValue("");

  // A second save must reuse the IDs returned by the first write.
  fireEvent.click(page.getByRole("button", { name: "Alle Änderungen speichern" }));
  await waitFor(() => expect(changed).toHaveBeenCalledTimes(2));
  expect(complete).not.toHaveBeenCalled();
  expect(setup["metric_config"]).toMatchObject({
    items: materials.map((m) => ({ materialId: m["id"] })),
  });
  expect(materials).toHaveLength(3);
  const settings = await loadComparisonSettings(company.id, company.name);
  expect(settings.metrics.slice(2).map((m) => [m.label, m.unit])).toEqual([
    ["Papp-Untersetzer", "Stück"],
    ["Handseife", "Kartons"],
    ["Nachfüllseife", "Spender"],
  ]);

  // Saving only one section must keep the next group's pending input.
  change(names[1]!, "Entwurf");
  fireEvent.click(page.getByRole("button", { name: "Änderungen speichern · Betriebsmittel" }));
  await waitFor(() => expect(changed).toHaveBeenCalledTimes(3));
  expect(complete).not.toHaveBeenCalled();
  expect(names[1]).toHaveValue("Entwurf");
  expect(materials).toHaveLength(3);
});
