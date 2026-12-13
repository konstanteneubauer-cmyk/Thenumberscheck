import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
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
  from.mockImplementation((table: string) => {
    const query = {
      select: () => query,
      eq: () => query,
      order: () => query,
      insert(item: Record<string, unknown>) {
        materials.push({ ...item, id: "m" + materials.length });
        return query;
      },
      upsert(row: Record<string, unknown>) {
        setup = row;
        return {};
      },
      single: () => ({ data: table === "companies" ? company : materials.at(-1) }),
      maybeSingle: () => ({ data: setup }),
      limit: () => ({ data: [] }),
      data: table === "materials" ? materials : [],
    };
    return query;
  });
  const complete = vi.fn();
  const page = render(
    <QueryClientProvider client={new QueryClient()}>
      <CompanySetupWizard
        state={state}
        initialStep={3}
        onCompleted={complete}
        onStateChange={vi.fn()}
        onSignOut={vi.fn()}
      />
    </QueryClientProvider>,
  );
  const names = page.getAllByLabelText("Neuer Artikel");
  const units = page.getAllByLabelText("Einheit");
  const change = (field: HTMLElement, value: string) =>
    fireEvent.change(field, { target: { value } });
  change(names[0]!, "Seife");
  change(units[0]!, "Flaschen");
  fireEvent.click(page.getAllByText("Hinzufügen")[0]!);
  change(names[0]!, "Handseife");
  change(units[0]!, "Kartons");
  change(names[1]!, "Nachfüllseife");
  change(units[1]!, "__custom");
  fireEvent.click(page.getByRole("button", { name: "Alle Änderungen speichern" }));
  expect(materials).toHaveLength(0);
  change(page.getByLabelText("Eigene Einheit"), "Spender");
  fireEvent.click(page.getByRole("button", { name: "Alle Änderungen speichern" }));
  await waitFor(() => expect(complete).toHaveBeenCalledOnce());
  expect(setup["metric_config"]).toMatchObject({
    items: materials.map((m) => ({ materialId: m["id"] })),
  });
  expect(materials).toHaveLength(3);
  const settings = await loadComparisonSettings(company.id, company.name);
  expect(settings.metrics.slice(2).map((m) => [m.label, m.unit])).toEqual([
    ["Seife", "Flaschen"],
    ["Handseife", "Kartons"],
    ["Nachfüllseife", "Spender"],
  ]);
});
