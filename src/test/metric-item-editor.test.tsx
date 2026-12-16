import { Toaster } from "@/components/ui/sonner";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render, renderHook, waitFor } from "@testing-library/react";
import { useState, type ReactNode } from "react";
import { afterEach, expect, it, vi } from "vitest";
import { useItemDrafts } from "@/components/metric-item-editor";
import { CompanySetupWizard } from "@/components/company-setup-wizard";
import { resolveInitialCompanySetup } from "@/lib/company-setup";
import { loadComparisonSettings } from "@/lib/site-comparison-data";

const { from, rpc } = vi.hoisted(() => ({ from: vi.fn(), rpc: vi.fn() }));
vi.mock("@/integrations/supabase/client", () => ({ supabase: { from, rpc } }));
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
  rpc.mockImplementation((name, args) => {
    expect(name).toBe("tnc_save_metrics");
    expect(args.p_expected_updated_at).toBeNull();
    expect(args.p_company_id).toBe(company.id);
    for (const change of args.p_materials) {
      expect(change).toMatchObject({ isNew: true, active: true });
      expect(change.id).toMatch(/^[a-f0-9-]{36}$/);
      materials.push({ ...change, company_id: company.id });
    }
    setup = {
      company_id: company.id,
      metric_config: args.p_config,
      updated_at: String(++revision),
    };
    return { data: setup["updated_at"], error: null };
  });
  from.mockImplementation((table: string) => {
    const query = {
      select: () => query,
      eq: () => query,
      order: () => query,
      range: () => query,
      update(row: Record<string, unknown>) {
        if (table === "company_setup") setup = { ...setup, ...row, updated_at: String(++revision) };
        return query;
      },
      insert(item: Record<string, unknown>) {
        if (table === "company_setup") setup = { ...item, updated_at: String(++revision) };
        else throw new Error("Individual material writes must never be attempted");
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

  // A second save must reuse the IDs persisted by the transaction.
  fireEvent.click(page.getByRole("button", { name: "Alle Änderungen speichern" }));
  await waitFor(() => expect(changed).toHaveBeenCalledTimes(2));
  expect(complete).not.toHaveBeenCalled();
  expect(setup["metric_config"]).toMatchObject({
    items: materials.map((m) => ({ materialId: m["id"] })),
  });
  expect(materials).toHaveLength(3);
  expect(rpc).toHaveBeenCalledOnce();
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

it("keeps the existing bottle price independent from a new litre suggestion", () => {
  const state = resolveInitialCompanySetup({ id: "c", name: "Test" }, null, [], []);
  state.industry = "Fitnessstudio";
  state.setupCompleted = true;
  state.metrics = {
    industry: "Restaurant / Gastronomie",
    groups: { strom: true, wasser: true, betriebsmittel: true, zusatz: true },
    items: [
      {
        id: "betriebsmittel-reinigungsmittel",
        group: "betriebsmittel",
        materialId: "cleaner",
        name: "Reinigungsmittel",
        unit: "Flaschen",
        active: true,
        tariff: { standard: "3,55", branches: {} },
      },
    ],
  };
  const page = render(
    <QueryClientProvider client={new QueryClient()}>
      <CompanySetupWizard
        state={state}
        initialStep={3}
        onCompleted={vi.fn()}
        onStateChange={vi.fn()}
        onSignOut={vi.fn()}
      />
    </QueryClientProvider>,
  );
  fireEvent.click(page.getByRole("button", { name: "Vorschläge für Fitnessstudio übernehmen" }));
  const [litres, bottles] = page.getAllByLabelText("Preis für Reinigungsmittel für alle Standorte");
  fireEvent.change(litres!, { target: { value: "1,76" } });
  expect(litres).toHaveValue("1,76");
  expect(bottles).toHaveValue("3,55");
});

it("offers the regional assignment fields as soon as regional management is enabled", () => {
  const state = resolveInitialCompanySetup({ id: "c", name: "Test" }, null, [], []);
  const page = render(
    <QueryClientProvider client={new QueryClient()}>
      <CompanySetupWizard
        state={state}
        initialStep={1}
        onCompleted={vi.fn()}
        onStateChange={vi.fn()}
        onSignOut={vi.fn()}
      />
    </QueryClientProvider>,
  );
  fireEvent.change(page.getByLabelText(/Anzahl Ihrer Standorte/), { target: { value: "2" } });
  fireEvent.click(page.getAllByRole("button", { name: "Ja" })[0]!);
  expect(page.getByText(/Noch keine Region angelegt/)).toBeVisible();
  fireEvent.change(page.getByLabelText("Anzahl der Regionalleitungen"), {
    target: { value: "2" },
  });
  expect(page.getByLabelText("Name der Region 2")).toBeVisible();
  expect(page.getByText("0 von 2 zugeordnet")).toBeVisible();
});

it.each(["Stückpaket", "Literkanister"])(
  "leaves the custom field open while typing %s",
  (value) => {
    const state = resolveInitialCompanySetup(
      { id: "c", name: "Test" },
      null,
      [],
      [{ id: "m", name: "Seife", company_id: "c", unit: "Flaschen", active: true }],
    );
    state.setupCompleted = true;
    const page = render(
      <QueryClientProvider client={new QueryClient()}>
        <CompanySetupWizard
          state={state}
          initialStep={3}
          onCompleted={vi.fn()}
          onStateChange={vi.fn()}
          onSignOut={vi.fn()}
        />
      </QueryClientProvider>,
    );
    const field = page.getByLabelText("Erfassungseinheit für Seife");
    fireEvent.change(field, { target: { value: "__custom" } });
    for (let n = 1; n <= value.length; n++) {
      fireEvent.change(page.getByLabelText("Eigene Einheit für Seife"), {
        target: { value: value.slice(0, n) },
      });
    }
    expect(page.getByLabelText("Eigene Einheit für Seife")).toHaveValue(value);
    expect(field).toHaveValue("__custom");
    fireEvent.change(field, { target: { value: "Liter" } });
    expect(field).toHaveValue("Liter");
    expect(page.queryByLabelText("Eigene Einheit für Seife")).not.toBeInTheDocument();
  },
);

it("identifies the affected empty region before removal and offers a valid plan for old excess regions", () => {
  const state = resolveInitialCompanySetup(
    { id: "c", name: "Test" },
    null,
    [{ id: "west", company_id: "c", name: "West", city: "Berlin", area_sqm: 100 }],
    [],
  );
  state.industry = "Restaurant / Gastronomie";
  state.useRegionalManagers = true;
  state.regions = [
    { name: "Harz Mitte", branchIds: ["planned"] },
    { name: "Harz West", branchIds: ["west"] },
  ];
  const renderPlan = (step: 1 | 2) =>
    render(
      <QueryClientProvider client={new QueryClient()}>
        <CompanySetupWizard
          state={state}
          initialStep={step}
          onCompleted={vi.fn()}
          onStateChange={vi.fn()}
          onSignOut={vi.fn()}
        />
      </QueryClientProvider>,
    );
  const old = renderPlan(1);
  expect(old.getByLabelText("Anzahl der Regionalleitungen")).toHaveValue(1);
  expect(old.getByLabelText("Name der Region 1")).toHaveValue("Harz West");
  expect(old.getByText(/Beim Speichern entfallen/)).toHaveTextContent("Harz Mitte");
  old.unmount();
  state.branches.push({
    id: "planned",
    name: "Neu",
    area: "",
    city: "",
    counts: {},
    persisted: false,
  });
  state.plannedBranchCount = 2;
  const page = renderPlan(2);
  fireEvent.click(page.getByRole("button", { name: "Entfernen" }));
  const request = page.getByRole("alertdialog", { name: "Standort entfernen" });
  expect(request).toHaveTextContent("Harz Mitte");
  expect(request).not.toHaveTextContent("Harz West");
  fireEvent.click(page.getByRole("button", { name: "Abbrechen" }));
  expect(page.queryByRole("alertdialog")).toBeNull();
  expect(page.getByLabelText("Standort 2")).toBeVisible();
});

it("does not block a section save after an unused custom unit was cancelled", () => {
  const { result } = renderHook(useItemDrafts);
  const input = (unit: string) =>
    act(() =>
      result.current.editor("betriebsmittel").onChange({
        itemName: "",
        ownUnit: "Becher",
        unit,
      }),
    );
  input("__custom");
  expect(result.current.pendingItems()).toBeNull();
  input("Stück");
  expect(result.current.pendingItems()).toEqual([]);
});

it.each(["Rollen", "Rollen "])(
  "preserves one pending price for %j after industry suggestions",
  (unit) => {
    const state = resolveInitialCompanySetup({ id: "c", name: "Demo" }, null, [], []);
    state.industry = "Fitnessstudio";
    state.setupCompleted = true;
    state.metrics = {
      industry: "Restaurant / Gastronomie",
      groups: { strom: true, wasser: true, betriebsmittel: true, zusatz: true },
      items: [
        {
          id: "betriebsmittel-toilettenpapier",
          group: "betriebsmittel",
          name: "Toilettenpapier",
          unit,
          active: true,
        },
      ],
    };
    const page = render(
      <QueryClientProvider client={new QueryClient()}>
        <CompanySetupWizard
          state={state}
          initialStep={3}
          onCompleted={vi.fn()}
          onStateChange={vi.fn()}
          onSignOut={vi.fn()}
        />
      </QueryClientProvider>,
    );
    const price = () => page.getByLabelText("Preis für Toilettenpapier für alle Standorte");
    fireEvent.change(price(), { target: { value: "0,57" } });
    fireEvent.click(page.getByRole("button", { name: "Vorschläge für Fitnessstudio übernehmen" }));
    expect(price()).toHaveValue("0,57");
    expect(page.getByText("Shakes")).toBeVisible();
  },
);
