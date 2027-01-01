import { useState } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { CompanySetupWizard } from "@/components/company-setup-wizard";
import {
  resolveInitialCompanySetup,
  saveCompanyStep2Complete,
  saveCompanyStep2Draft,
  saveCompanyStep3Complete,
  type CompanySetupState,
  type DbBranchRow,
  type DbCompanySetupRow,
} from "@/lib/company-setup";
import { changeMaterialUnit, validateMetrics, defaultMetrics } from "@/lib/setup";

const { request, saved } = vi.hoisted(() => ({ request: vi.fn<typeof fetch>(), saved: vi.fn() }));
vi.mock("@/lib/save-notice", () => ({ showSaved: saved, clearSaveNotice: vi.fn() }));
vi.mock("@tanstack/react-router", () => ({
  Link: () => null,
  useLocation: () => ({ pathname: "/kennzahlen" }),
}));
vi.mock("@/integrations/supabase/client", async () => {
  const { createClient } = await import("@supabase/supabase-js");
  return {
    supabase: createClient("https://setup.invalid", "test", {
      global: { fetch: request },
      auth: { persistSession: false, autoRefreshToken: false },
    }),
  };
});

const company = { id: "c", name: "Test" };
const restaurant = "Restaurant / Gastronomie";
const branch = {
  id: "a",
  company_id: "c",
  name: "Nord",
  city: "Thale",
  area_sqm: 100,
  capacity_counts: { seats: 25 },
};
let setup: DbCompanySetupRow;
let sites: DbBranchRow[];
const load = () => resolveInitialCompanySetup(company, setup, sites, []);

beforeEach(() => {
  sites = [];
  setup = {
    company_id: "c",
    industry: restaurant,
    planned_branch_count: 1,
    use_regional_managers: false,
    use_branch_managers: false,
    branch_drafts: [],
    updated_at: "1",
    other_capacity_label: "",
    metric_config: null,
    current_step: 2,
    setup_completed: false,
  };
  saved.mockClear();
  request.mockReset().mockImplementation(async (url, init) => {
    const { pathname } = new URL(String(url));
    const data = JSON.parse(String(init?.body ?? "{}"));
    if (pathname.endsWith("/branches") && init?.method === "GET") return Response.json(sites);
    if (pathname.endsWith("/branches") && init?.method === "PATCH") {
      sites[0] = { ...sites[0], ...data };
      return Response.json(sites);
    }
    if (pathname.endsWith("/rpc/tnc_register_branch")) {
      sites.push(data.p_branch);
      return Response.json(data.p_branch);
    }
    if (pathname.endsWith("/rpc/tnc_save_company_settings")) {
      setup = { ...setup, ...data.p_setup, updated_at: String(Number(setup.updated_at) + 1) };
      return Response.json(setup.updated_at);
    }
    if (!pathname.endsWith("/company_setup")) return Response.json({}, { status: 400 });
    if (init?.method === "PATCH")
      setup = { ...setup, ...data, updated_at: String(Number(setup.updated_at) + 1) };
    return Response.json([setup]);
  });
});
afterEach(cleanup);

function open(initialStep: 1 | 2 | 3, initial = load()) {
  function Editor() {
    const [state, set] = useState<CompanySetupState>(initial);
    return (
      <CompanySetupWizard
        initialStep={initialStep}
        state={state}
        onStateChange={set}
        onCompleted={vi.fn()}
        onSignOut={vi.fn()}
      />
    );
  }
  render(
    <QueryClientProvider client={new QueryClient()}>
      <Editor />
    </QueryClientProvider>,
  );
}

const change = (field: HTMLElement, value: string) =>
  fireEvent.change(field, { target: { value } });
const click = (name: string) => fireEvent.click(screen.getByRole("button", { name }));

it("saves the cleaning industry from the dropdown and reopens it after setup", async () => {
  const industry = "Reinigung / Gebäudereinigung";
  open(1);
  change(screen.getByRole("combobox", { name: /Branche/ }), industry);
  click("Speichern und weiter");
  expect(await screen.findByLabelText(/Fläche in m²/)).toBeVisible();
  expect(screen.queryByLabelText(/Reinigungsobjekte/)).toBeNull();
  expect(setup.industry).toBe(industry);
  expect(screen.queryByLabelText(/Bezeichnung Ihrer Vergleichsgröße/)).toBeNull();

  sites.push({ ...branch, capacity_counts: {} });
  request.mockImplementationOnce(async (url, init) => {
    expect(new URL(String(url)).pathname).toContain("/rpc/tnc_save_metrics");
    const payload = JSON.parse(String(init?.body));
    expect(payload.p_config.industry).toBe(industry);
    expect(payload.p_complete).toBe(true);
    setup = { ...setup, metric_config: payload.p_config, setup_completed: true, current_step: 3 };
    return Response.json("3");
  });
  await saveCompanyStep3Complete(load(), defaultMetrics(industry));
  expect(setup.setup_completed).toBe(true);
  cleanup();
  open(1);
  expect(screen.getByRole("combobox", { name: /Branche/ })).toHaveValue(industry);
});

it("redirects an incomplete request for step 3 to the missing branches and rejects both write paths", async () => {
  setup.current_step = 3;
  setup.planned_branch_count = 2;
  sites.push(branch);
  open(3);
  expect(screen.getByText("Standorte erfassen")).toBeVisible();
  expect(screen.queryByText("Einrichtung abschließen")).toBeNull();
  const metrics = defaultMetrics(restaurant);
  await expect(saveCompanyStep3Complete(load(), metrics)).rejects.toThrow("Standorte");
  await expect(saveCompanyStep3Complete(load(), { ...metrics, items: [] })).rejects.toThrow(
    "Standorte",
  );
  expect(request).not.toHaveBeenCalled();
});

it("requires the custom denominator even when the branch is already persisted", async () => {
  setup.industry = "Sonstige Branche";
  sites.push({ ...branch, capacity_counts: { other: 32 } });
  open(3);
  expect(screen.getByLabelText(/Bezeichnung Ihrer Vergleichsgröße/)).toBeVisible();
  await expect(saveCompanyStep3Complete(load(), load().metrics!)).rejects.toThrow(
    "Vergleichsgrößen",
  );
  expect(request).not.toHaveBeenCalled();
});

it("keeps all branch drafts when using the upper progress bar", async () => {
  open(2);
  change(screen.getByLabelText(/Standortname/), "Hauptsitz");
  change(screen.getByLabelText(/Fläche/), "275");
  click("Unternehmen");
  fireEvent.click(await screen.findByText("Speichern und weiter"));
  expect(await screen.findByDisplayValue("Hauptsitz")).toBeVisible();
  expect(screen.getByLabelText(/Fläche/)).toHaveValue("275");
  expect(load().branches[0]).toMatchObject({ name: "Hauptsitz", area: "275" });
});

it.each([true, false])(
  "preserves edited prices and items across step changes (resumed %s)",
  async (resumed) => {
    sites.push(branch);
    const state = load();
    if (!resumed) state.metrics = null;
    open(3, state);
    change(screen.getByLabelText(/Strompreis für alle/), "0,37");
    change(screen.getAllByLabelText("Neuer Artikel")[0]!, "Waschlappen");
    fireEvent.click(screen.getAllByText("Hinzufügen")[0]!);
    change(screen.getByLabelText("Preis für Waschlappen für alle Standorte"), "3,50");
    fireEvent.click(screen.getByLabelText("Toilettenpapier erfassen"));
    change(screen.getAllByLabelText("Neuer Artikel")[0]!, "Entwurf");
    click("Zurück");
    click("Weiter: Kennzahlen festlegen");
    expect(await screen.findByLabelText(/Strompreis für alle/)).toHaveValue("0,37");
    expect(screen.getByLabelText("Preis für Waschlappen für alle Standorte")).toHaveValue("3,50");
    expect(screen.getByLabelText("Toilettenpapier erfassen")).not.toBeChecked();
    expect(screen.getAllByLabelText("Neuer Artikel")[0]).toHaveValue("Entwurf");
  },
);

it("does not start any write when a later location still needs its postal code", async () => {
  setup.planned_branch_count = 2;
  sites.push(branch, { ...branch, id: "b", name: "Süd", city: "Berlin" });
  const state = load();
  const edited = state.branches.map((b) => ({ ...b, area: "250" }));
  await expect(saveCompanyStep2Complete(state, edited, "")).rejects.toThrow("PLZ");
  await expect(saveCompanyStep2Draft(state, edited, "", 2)).rejects.toThrow("PLZ");
  open(2);
  click("Weiter: Kennzahlen festlegen");
  expect(screen.getByText(/PLZ für „Süd“/)).toBeVisible();
  expect(request).not.toHaveBeenCalled();
});

it("stores the custom capacity label on the very first card save", async () => {
  setup.industry = "Sonstige Branche";
  open(2);
  change(screen.getByLabelText(/Standortname/), "West");
  change(screen.getByLabelText(/^Ort/), "Thale");
  change(screen.getByLabelText(/Fläche/), "100");
  change(screen.getByLabelText(/Bezeichnung Ihrer Vergleichsgröße/), "Arbeitsplätze");
  change(screen.getByLabelText(/^Arbeitsplätze/), "32");
  click("Standort speichern");
  await waitFor(() => expect(saved).toHaveBeenCalledOnce());
  expect(load()).toMatchObject({
    otherCapacityLabel: "Arbeitsplätze",
    setupCompleted: false,
    branches: [{ name: "West", persisted: true, counts: { other: "32" } }],
  });
});

it("rejects incomplete inactive and old-unit prices, then allows a corrected price", async () => {
  sites.push(branch);
  const state = load();
  const base = state.metrics!;
  const item = { ...base.items[0]!, unit: "Flaschen", tariff: { standard: "3,", branches: {} } };
  const carton = {
    ...changeMaterialUnit(item, "Kartons"),
    tariff: { standard: "14", branches: {} },
  };
  for (const draft of [carton, { ...item, active: false }]) {
    const config = { ...base, items: [draft] };
    await expect(saveCompanyStep3Complete(state, config)).rejects.toThrow("Flaschen");
    await expect(
      saveCompanyStep3Complete({ ...state, setupCompleted: true }, config, "betriebsmittel"),
    ).rejects.toThrow("Flaschen");
  }
  expect(request).not.toHaveBeenCalled();
  const corrected = {
    ...changeMaterialUnit(carton, "Flasche"),
    tariff: { standard: "3,50", branches: { nord: "2," } },
  };
  expect(validateMetrics({ ...base, items: [corrected] })).toBeTruthy();
  corrected.tariff.branches.nord = "2,50";
  expect(validateMetrics({ ...base, items: [corrected] })).toBeNull();
  expect(changeMaterialUnit(corrected, "Flaschen").tariff).toEqual(corrected.tariff);
  expect(changeMaterialUnit(corrected, "Kartons").tariff).toEqual(carton.tariff);
});

it("rejects a stale draft when another editor has registered the same branch ID", async () => {
  const state = load();
  const id = state.branches[0]!.id;
  sites.push({ ...branch, id });
  await expect(
    saveCompanyStep2Draft(state, [{ ...state.branches[0]!, name: "Neuer Entwurf" }], "", 1),
  ).rejects.toThrow("zwischenzeitlich");
  expect(request.mock.calls.map(([, options]) => options?.method)).toEqual(["GET"]);
  expect(load().branches[0]?.name).toBe("Nord");
});

it("reports a partial card save and reuses the saved ID after a failed label update", async () => {
  setup.industry = "Sonstige Branche";
  const state = load();
  state.branches[0] = {
    ...state.branches[0]!,
    name: "Test",
    city: "Thale",
    counts: { other: "32" },
    area: "100",
  };
  state.otherCapacityLabel = "";
  open(2, state);
  change(screen.getByLabelText(/Bezeichnung Ihrer Vergleichsgröße/), "Arbeitsplätze");
  const handler = request.getMockImplementation()!;
  request
    .mockImplementationOnce(handler)
    .mockImplementationOnce(handler)
    .mockResolvedValueOnce(Response.json({ message: "Failed" }, { status: 400 }));
  click("Standort speichern");
  expect(await screen.findByText(/bereits gespeichert/)).toBeVisible();
  expect(saved).not.toHaveBeenCalled();
  expect(sites).toHaveLength(1);
  click("Standort speichern");
  await waitFor(() => expect(saved).toHaveBeenCalledOnce());
  expect(sites).toHaveLength(1);
  expect(load().otherCapacityLabel).toBe("Arbeitsplätze");
});

it("drops a stale duplicate price for the active unit on reload without losing other tariffs", () => {
  const soap = { id: "s", company_id: "c", name: "Seife", active: true, unit: "Flaschen" };
  const current = { standard: "3,50", branches: {} };
  const carton = { standard: "14", branches: {} };
  const stale = { standard: "3,", branches: {} };
  setup.metric_config = {
    ...defaultMetrics(restaurant),
    items: [
      {
        ...soap,
        materialId: soap.id,
        group: "betriebsmittel",
        tariff: current,
        pastPrices: { Flasche: stale, Flaschen: stale, Kartons: carton },
      },
    ],
  };
  const config = resolveInitialCompanySetup(company, setup, [branch], [soap]).metrics!;
  expect(config.items[0]?.pastPrices).toEqual({ Kartons: carton });
  expect(config.items[0]?.tariff).toEqual(current);
  expect(validateMetrics(config)).toBeNull();
  expect(changeMaterialUnit(config.items[0]!, "Kartons").tariff).toEqual(carton);
});

it.each([false, true])(
  "reports an incomplete setup if a site changes before the server commits (materials: %s)",
  async (materials) => {
    sites.push(branch);
    const metrics = defaultMetrics(restaurant);
    if (!materials) metrics.items = [];
    request.mockResolvedValueOnce(Response.json({ code: "23514" }, { status: 400 }));
    await expect(saveCompanyStep3Complete(load(), metrics)).rejects.toThrow(
      "Einrichtung nicht abgeschlossen",
    );
    expect(request).toHaveBeenCalledTimes(1);
    expect(String(request.mock.calls[0]![0])).toContain(
      materials ? "/rpc/tnc_save_metrics" : "/company_setup",
    );
    expect(setup.setup_completed).toBe(false);
    expect(saved).not.toHaveBeenCalled();
  },
);

it("keeps a cleaning customer without a meter or area, saves warehouse meters independently and restores the customer default", async () => {
  setup.industry = "Reinigung / Gebäudereinigung";
  sites = [
    {
      ...branch,
      name: "Arztpraxis Innenstadt",
      area_sqm: null,
      postal_code: "06502",
      capacity_counts: {},
    },
  ];
  open(2);
  expect(screen.getByLabelText("Einsatzort bei der Kundschaft")).toBeChecked();
  expect(screen.queryByRole("checkbox", { name: "Wasser" })).toBeNull();
  fireEvent.click(screen.getByRole("radio", { name: "Eigenes Lager / eigene Büroräume" }));
  expect(screen.getByLabelText("Strom")).not.toBeChecked();
  expect(screen.getByLabelText("Wasser")).not.toBeChecked();
  change(screen.getByLabelText(/Fläche in m²/), "90");
  fireEvent.click(screen.getByLabelText("Wasser"));
  click("Standort speichern");
  await waitFor(() =>
    expect(sites[0]?.capacity_counts).toMatchObject({
      cleaningSite: { kind: "warehouse", strom: false, wasser: true },
    }),
  );
  cleanup();
  open(3);
  expect(screen.getByRole("heading", { name: "Wasser" })).toBeVisible();
  expect(screen.queryByRole("heading", { name: "Strom" })).toBeNull();
  cleanup();
  open(2);
  expect(screen.getByLabelText("Wasser")).toBeChecked();
  fireEvent.click(screen.getByLabelText("Einsatzort bei der Kundschaft"));
  change(screen.getByLabelText(/Fläche in m²/), "");
  click("Standort speichern");
  await waitFor(() =>
    expect(sites[0]).toMatchObject({
      area_sqm: null,
      capacity_counts: { cleaningSite: { kind: "customer", strom: false, wasser: false } },
    }),
  );
  cleanup();
  open(3);
  expect(screen.getByText("Kennzahlen festlegen", { selector: "h1" })).toBeVisible();
  expect(screen.queryByRole("heading", { name: /^(Strom|Wasser)$/ })).toBeNull();
  expect(screen.queryByLabelText("Wöchentlicher Ablesetag")).toBeNull();
});
