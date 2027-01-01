import { afterEach, expect, it, vi } from "vitest";
import { cleanup, screen, fireEvent, render, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { JobEditor } from "@/components/jobs/job-editor";
import { fetchWorkHourWarnings, knownDayWarnings } from "@/lib/job-work-hours";
import { weekdays, type Job, type JobData, type JobAction } from "@/lib/jobs";

vi.mock("@/lib/company-setup", () => ({
  loadCompanySetup: async () => ({ companyId: "x", metrics: null }),
}));
vi.mock("@/lib/job-work-hours", async (original) => ({
  ...(await original<typeof import("@/lib/job-work-hours")>()),
  fetchWorkHourWarnings: vi.fn(async () => []),
}));
afterEach(cleanup);

const job: Job = {
  id: "job",
  date: "2026-12-10",
  site: "Hotel",
  task: "Fenster",
  version: 1,
  plan: {
    revenue: 500,
    labor: [{ employeeId: "1", name: "Anna", rate: 40, hours: 8 }],
    expenses: [{ kind: "material", name: "Reiniger", price: 10, quantity: 3 }],
  },
  actual: null,
};
const data: JobData = {
  companyId: "x",
  config: null,
  configVersion: 0,
  rate: 62,
  employees: [
    { id: "1", name: "Anne", readerId: null, role: "", rate: 58, archived: true, version: 3 },
  ],
  jobs: [job],
};

function setup(mode: "actual" | "plan" = "actual", current = job) {
  const save = vi.fn(async (action: JobAction) => {
    if (action.kind !== "actual" && action.kind !== "plan") throw new Error("Unexpected action");
    return { ...data, jobs: [{ ...action.job, version: action.job.version + 1 }] };
  });
  const close = vi.fn();
  const client = new QueryClient();
  function editor(entry: Job) {
    return (
      <QueryClientProvider client={client}>
        <JobEditor
          job={entry}
          data={{ ...data, jobs: [entry] }}
          mode={mode}
          save={save}
          date="2026-12-10"
          today={mode === "plan" ? "2026-12-10" : "2026-12-18"}
          onClose={close}
        />
      </QueryClientProvider>
    );
  }
  const obj = render(editor(current));
  return {
    save,
    close,
    refresh: (entry: Job) => obj.rerender(editor(entry)),
    submit: () =>
      fireEvent.click(
        screen.getByText(mode === "actual" ? "Ist-Werte speichern" : "Plan speichern"),
      ),
  };
}

function input(name: string, value: string) {
  fireEvent.change(screen.getByLabelText(name), { target: { value } });
}

it("submits only actuals using the archived rate and original revision after a refresh", async () => {
  const context = setup();
  expect(screen.getByText(/40,00.*\/h/)).toBeInTheDocument();
  expect(screen.getByLabelText("Datum")).toHaveAttribute("readonly");
  input("Umsatz netto (€)", "300");
  input("Stunden pro Tag · Person 1", "8,25");
  context.refresh({ ...job, version: 2 });
  expect(screen.getByText(/60,00.*fehlen zur Kostendeckung/)).toBeInTheDocument();
  context.submit();
  await waitFor(() => expect(context.close).toHaveBeenCalledTimes(1));
  expect(context.save).toHaveBeenCalledWith({
    kind: "actual",
    job: {
      ...job,
      actual: { ...job.plan, revenue: 300, labor: [{ ...job.plan.labor[0], hours: 8.25 }] },
    },
  });
});

it("rejects invalid hours, quantities, precision and past months while allowing future plans", async () => {
  const context = setup("plan");
  for (const bad of ["-1", "0", "24,01", "0.001", "1e1", "", "0x10", "X"]) {
    input("Stunden pro Tag · Person 1", bad);
    context.submit();
    expect(context.save).not.toHaveBeenCalled();
  }
  input("Stunden pro Tag · Person 1", "12");
  input("Menge", "0");
  context.submit();
  expect(context.save).not.toHaveBeenCalled();
  input("Menge", "3");
  input("Einzelpreis (€)", "3.999");
  context.submit();
  expect(context.save).not.toHaveBeenCalled();
  input("Einzelpreis (€)", "3,99");
  input("Datum", "2026-11-30");
  context.submit();
  expect(context.save).not.toHaveBeenCalled();
  input("Datum", "2027-01-01");
  context.submit();
  await waitFor(() => expect(context.close).toHaveBeenCalledTimes(1));
});

it.each(["2026-12-19", "2026-11-30"])("locks actuals for an unavailable day %s", (date) => {
  const context = setup("actual", { ...job, date });
  expect(screen.getByLabelText("Stunden pro Tag · Person 1")).toBeDisabled();
  expect(screen.getByText("Ist-Werte speichern")).toBeDisabled();
  fireEvent.submit(screen.getByRole("form"));
  expect(context.save).not.toHaveBeenCalled();
});

it("keeps a person's flat fee when actual hours differ from the plan", async () => {
  const planned = {
    ...job.plan,
    expenses: [],
    labor: [{ employeeId: "1", name: "Anna", hours: 4, rate: 60, flat: true }],
  };
  const fixed = { ...job, plan: planned };
  const context = setup("actual", fixed);
  expect(screen.getByText(/60,00.*je Einsatz/)).toBeVisible();
  input("Stunden pro Tag · Person 1", "2");
  context.submit();
  await waitFor(() => expect(context.close).toHaveBeenCalledTimes(1));
  expect(context.save).toHaveBeenCalledWith({
    kind: "actual",
    job: { ...fixed, actual: { ...planned, labor: [{ ...planned.labor[0], hours: 2 }] } },
  });
});

it("offers the cleaning practice as a job site and keeps manual entry available", async () => {
  HTMLElement.prototype.scrollIntoView ??= () => {};
  const opening = [0, 52, 52, 52, 52, 52, 0];
  const base = { city: "Thale", region: "ST", days: opening };
  const calendar = {
    year: 2027,
    paid: opening,
    national: opening,
    sites: [
      {
        ...base,
        id: "p",
        name: "Arztpraxis",
        cleaningSite: { kind: "customer" as const, strom: false, wasser: false },
      },
      {
        ...base,
        id: "l",
        name: "Lager",
        cleaningSite: { kind: "warehouse" as const, strom: true, wasser: true },
      },
    ],
  };
  render(
    <QueryClientProvider client={new QueryClient()}>
      <JobEditor
        data={{
          ...data,
          calendar,
          employees: data.employees.map((person) => ({ ...person, archived: false })),
        }}
        job={null}
        mode="plan"
        date="2027-01-04"
        today="2027-01-04"
        onClose={vi.fn()}
        save={vi.fn()}
      />
    </QueryClientProvider>,
  );
  const selector = screen.getByRole("combobox", { name: "Einsatzort" });
  fireEvent.keyDown(selector, { key: "Enter" });
  expect(screen.queryByRole("option", { name: /Lager/ })).toBeNull();
  fireEvent.click(await screen.findByRole("option", { name: "Arztpraxis · Thale" }));
  expect(selector).toHaveTextContent("Arztpraxis · Thale");
  fireEvent.keyDown(selector, { key: "Enter" });
  fireEvent.click(await screen.findByRole("option", { name: "Anderer Einsatzort" }));
  expect(screen.getByLabelText("Name des Einsatzorts")).toHaveValue("");
});

it("plans a two-hour weekly series from its first matching day and supports an inclusive end", async () => {
  const close = vi.fn();
  const save = vi.fn(async (action: JobAction) => {
    if (action.kind !== "series") throw new Error("expected weekly series");
    const visit = {
      ...action.job,
      id: "first-visit",
      version: 1,
      series: { ...action.rule, id: action.job.id, version: 1 },
    };
    return { ...data, jobs: [visit] };
  });
  const employee = { ...data.employees[0]!, name: "Agnes", rate: 21.67, archived: false };
  render(
    <QueryClientProvider client={new QueryClient()}>
      <JobEditor
        data={{
          ...data,
          employees: [employee],
          calendar: {
            year: 2027,
            paid: [],
            national: [],
            holidays: { ST: ["2027-01-06", "2027-03-29"] },
            sites: [
              {
                id: "praxis",
                name: "Arztpraxis Innenstadt",
                city: "Thale",
                region: "ST",
                days: [],
              },
            ],
          },
        }}
        job={null}
        mode="plan"
        save={save}
        onClose={close}
        date="2027-01-02"
        today="2027-01-01"
      />
    </QueryClientProvider>,
  );
  input("Einsatzort", "Arztpraxis Innenstadt");
  input("Tätigkeit", "Reinigung");
  fireEvent.click(screen.getByRole("button", { name: "Wöchentlich" }));
  fireEvent.click(screen.getByRole("button", { name: "Montag" }));
  fireEvent.click(screen.getByRole("button", { name: "Dienstag" }));
  fireEvent.click(screen.getByRole("button", { name: "Mittwoch" }));
  fireEvent.click(screen.getByRole("button", { name: "Bis Datum" }));
  input("Enddatum (einschließlich)", "2027-01-03");
  expect(screen.getByRole("checkbox", { name: "Feiertage auslassen" })).toBeChecked();
  expect(screen.getByText("Sachsen-Anhalt")).toBeInTheDocument();
  expect(
    within(screen.getByRole("group", { name: "Einnahmen" })).getByRole("button", {
      name: "Monatlich",
    }),
  ).toHaveAttribute("aria-pressed", "true");
  expect(screen.getByRole("group", { name: "Einnahmen" }).nextElementSibling).toContainElement(
    screen.getByLabelText("Monatlicher Umsatz netto (€)"),
  );
  input("Monatlicher Umsatz netto (€)", "2000");
  fireEvent.keyDown(screen.getByRole("combobox", { name: "Person 1" }), { key: "Enter" });
  fireEvent.click(await screen.findByRole("option", { name: /Agnes/ }));
  input("Stunden pro Tag · Person 1", "2");
  fireEvent.click(screen.getByRole("button", { name: "Serie speichern" }));
  expect(screen.getByRole("alert")).toHaveTextContent("kein Einsatz");
  expect(save).not.toHaveBeenCalled();
  input("Enddatum (einschließlich)", "2027-03-31");
  expect(screen.getByText(/Erster Einsatz am 04.01.2027/)).toBeInTheDocument();
  const summary = within(screen.getByRole("complementary"));
  expect(summary.getByText("Januar 2027")).toBeVisible();
  expect(summary.getByText(/11 Einsätze × 2 h · regulär 6 h pro Woche/)).toBeVisible();
  expect(summary.getByText("Stunden").parentElement).toHaveTextContent("22");
  expect(summary.getByText("Personal").parentElement).toHaveTextContent("476,74 €");
  expect(summary.getByText("Deckungsbeitrag").parentElement).toHaveTextContent("1.523,26 €");
  expect(summary.getByText(/69,24.*je Personalstunde/)).toBeVisible();
  fireEvent.click(screen.getByRole("checkbox", { name: "Feiertage auslassen" }));
  expect(summary.getByText(/12 Einsätze × 2 h/)).toBeVisible();
  fireEvent.click(screen.getByRole("checkbox", { name: "Feiertage auslassen" }));
  fireEvent.click(summary.getByRole("button", { name: "Nächster Kalkulationsmonat" }));
  expect(summary.getByText("Februar 2027")).toBeVisible();
  expect(summary.getByText("Deckungsbeitrag").parentElement).toHaveTextContent("1.479,92 €");
  fireEvent.click(screen.getByRole("button", { name: "Einmalig für den Auftrag" }));
  expect(summary.getByText("Umsatz netto").parentElement).toHaveTextContent("0,00 €");
  expect(summary.getByText("Deckungsbeitrag").parentElement).toHaveTextContent("-520,08 €");
  fireEvent.click(
    within(screen.getByRole("group", { name: "Einnahmen" })).getByRole("button", {
      name: "Monatlich",
    }),
  );
  fireEvent.click(summary.getByRole("button", { name: "Nächster Kalkulationsmonat" }));
  expect(summary.getByText(/14 Einsätze × 2 h/)).toBeVisible();
  expect(summary.getByRole("button", { name: "Nächster Kalkulationsmonat" })).toBeDisabled();
  fireEvent.click(screen.getByRole("button", { name: "Serie speichern" }));
  await waitFor(() =>
    expect(close).toHaveBeenCalledWith(expect.objectContaining({ id: "first-visit" })),
  );
  expect(save).toHaveBeenCalledWith(
    expect.objectContaining({
      kind: "series",
      rule: {
        start: "2027-01-02",
        end: "2027-03-31",
        weekMask: 7,
        region: "ST",
        skipHolidays: true,
        revenueMode: "monthly",
      },
      job: expect.objectContaining({
        date: "2027-01-04",
        plan: expect.objectContaining({
          revenue: 2000,
          labor: [expect.objectContaining({ hours: 2, rate: 21.67 })],
        }),
      }),
    }),
  );
});

it("previews the next working visit, supports holidays by choice and a once-only contract", async () => {
  const close = vi.fn();
  const save = vi.fn(async (action: JobAction) => {
    if (action.kind !== "series") throw Error("expected series");
    return {
      ...data,
      jobs: [{ ...action.job, series: { ...action.rule, id: action.job.id, version: 1 } }],
    };
  });
  const calendar = {
    year: 2027,
    paid: [],
    national: [],
    sites: [],
    holidays: { ST: ["2027-01-06"], BE: [] },
  };
  render(
    <QueryClientProvider client={new QueryClient()}>
      <JobEditor
        data={{ ...data, calendar, employees: [{ ...data.employees[0]!, archived: false }] }}
        mode="plan"
        job={null}
        date="2027-01-06"
        today="2027-01-01"
        onClose={close}
        save={save}
      />
    </QueryClientProvider>,
  );
  input("Einsatzort", "Neuer Einsatzort");
  input("Tätigkeit", "Reinigung");
  expect(screen.queryByRole("button", { name: "Jeden Tag" })).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Wöchentlich" }));
  for (const name of weekdays) fireEvent.click(screen.getByRole("button", { name }));
  const select = screen.getByRole("combobox", { name: "Bundesland des Einsatzorts" });
  fireEvent.keyDown(select, { key: "Enter" });
  fireEvent.click(await screen.findByRole("option", { name: "Sachsen-Anhalt" }));
  expect(screen.getByText(/Erster Einsatz am 07.01.2027/)).toBeInTheDocument();
  fireEvent.click(screen.getByRole("checkbox", { name: "Feiertage auslassen" }));
  expect(screen.getByText(/Erster Einsatz am 06.01.2027/)).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Einmalig für den Auftrag" }));
  input("Einmaliger Umsatz netto (€)", "1000");
  fireEvent.keyDown(screen.getByRole("combobox", { name: "Person 1" }), { key: "Enter" });
  fireEvent.click(await screen.findByRole("option", { name: /Anne/ }));
  input("Stunden pro Tag · Person 1", "2");
  fireEvent.click(screen.getByRole("button", { name: "Serie speichern" }));
  await waitFor(() => expect(close).toHaveBeenCalled());
  expect(save).toHaveBeenCalledWith(
    expect.objectContaining({
      rule: expect.objectContaining({
        weekMask: 127,
        skipHolidays: false,
        region: null,
        revenueMode: "once",
      }),
      job: expect.objectContaining({
        date: "2027-01-06",
        plan: expect.objectContaining({ revenue: 1000 }),
      }),
    }),
  );
});

it("warns above ten daily hours across sites and permits saving", async () => {
  const warning = {
    date: job.date,
    name: "Anna",
    employeeId: "1",
    otherHours: 8,
    hours: 3,
    total: 11,
  };
  const preview = vi.mocked(fetchWorkHourWarnings);
  preview.mockImplementation(async (_companyId, draft) =>
    draft.labor[0]?.hours === 3 ? [warning] : [],
  );
  try {
    const editor = setup("plan");
    input("Stunden pro Tag · Person 1", "3");
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Anna · 10.12.2026 · 11 h insgesamt",
    );
    expect(screen.getByRole("alert")).toHaveTextContent(
      "8 h in anderen Einsätzen + 3 h in diesem Einsatz",
    );
    expect(preview).toHaveBeenCalledWith(
      "x",
      expect.objectContaining({ excludeJob: job.id, end: job.date }),
      expect.any(AbortSignal),
    );
    input("Stunden pro Tag · Person 1", "2");
    await waitFor(() => expect(screen.queryByRole("alert")).toBeNull());
    input("Stunden pro Tag · Person 1", "3");
    await screen.findByRole("alert");
    editor.submit();
    await waitFor(() => expect(editor.close).toHaveBeenCalledTimes(1));
  } finally {
    preview.mockResolvedValue([]);
  }
});

it("uses actual hours when available, excludes the edited visit, and keeps people and dates separate", () => {
  const other = {
    ...job,
    id: "other",
    site: "Büro",
    actual: { ...job.plan, labor: [{ ...job.plan.labor[0]!, hours: 7.99 }] },
  };
  const jobs = [job, other, { ...other, id: "elsewhere", date: "2026-12-11" }];
  const check = (hours: number) =>
    knownDayWarnings(
      job.date,
      [
        { employeeId: "1", name: "Anna", hours },
        { employeeId: "2", name: "Maria", hours: 8 },
      ],
      jobs,
      job.id,
    );
  expect(check(2.01)).toEqual([]);
  expect(check(2.02)).toEqual([
    { employeeId: "1", name: "Anna", date: job.date, hours: 2.02, otherHours: 7.99, total: 10.01 },
  ]);
});

it.each([
  { initialMask: 7, toggle: ["Donnerstag", "Freitag", "Samstag", "Sonntag"], savedMask: 127 },
  { initialMask: 127, toggle: ["Sonntag"], savedMask: 63 },
])(
  "edits the weekly selection of an existing order ($initialMask → $savedMask)",
  async ({ initialMask, toggle, savedMask }) => {
    const close = vi.fn();
    const save = vi.fn(async () => ({ ...data, changedOrderId: "original" }));
    const order = {
      id: "period",
      orderId: "original",
      version: 3,
      start: "2027-01-02",
      end: null,
      skipHolidays: false,
      weekMask: initialMask,
      revenueMode: "monthly" as const,
      site: "Arztpraxis",
      task: "Reinigung",
      plan: job.plan,
    };
    render(
      <QueryClientProvider client={new QueryClient()}>
        <JobEditor
          data={{ ...data, employees: [{ ...data.employees[0]!, archived: false }] }}
          order={order}
          mode="plan"
          job={null}
          date="2027-02-15"
          today="2027-01-15"
          onClose={close}
          save={save}
        />
      </QueryClientProvider>,
    );
    expect(screen.getByLabelText("Änderung gültig ab")).toHaveValue("2027-02-15");
    expect(screen.getByLabelText("Monatlicher Umsatz netto (€)")).toHaveValue("500");
    expect(screen.queryByRole("button", { name: "Jeden Tag" })).toBeNull();
    expect(screen.getByRole("button", { name: "Wöchentlich" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    for (const [index, name] of weekdays.entries()) {
      expect(screen.getByRole("button", { name })).toHaveAttribute(
        "aria-pressed",
        String(Boolean(initialMask & (1 << index))),
      );
    }
    for (const name of toggle) fireEvent.click(screen.getByRole("button", { name }));
    fireEvent.click(screen.getByText("Auftragsänderung speichern"));
    await waitFor(() => expect(close).toHaveBeenCalledWith(undefined, undefined, "original"));
    expect(save).toHaveBeenCalledWith(
      expect.objectContaining({
        kind: "reviseOrder",
        id: "period",
        version: 3,
        from: "2027-02-15",
        rule: expect.objectContaining({ weekMask: savedMask, start: "2027-02-15", end: null }),
      }),
    );
  },
);

it.each([
  { day: 20, first: "2027-02-20" },
  { day: 0, first: "2027-02-28" },
])(
  "saves monthly recurrence from an existing order ($day), independently of monthly billing",
  async ({ day, first }) => {
    const close = vi.fn();
    const save = vi.fn(async () => ({ ...data, changedOrderId: "original" }));
    const order = {
      id: "period",
      orderId: "original",
      version: 1,
      start: "2027-01-02",
      end: null,
      skipHolidays: false,
      weekMask: 127,
      monthDay: 15,
      revenueMode: "monthly" as const,
      site: "Arztpraxis",
      task: "Reinigung",
      plan: job.plan,
    };
    render(
      <QueryClientProvider client={new QueryClient()}>
        <JobEditor
          data={{ ...data, employees: [{ ...data.employees[0]!, archived: false }] }}
          order={order}
          mode="plan"
          job={null}
          date="2027-02-05"
          today="2027-01-15"
          onClose={close}
          save={save}
        />
      </QueryClientProvider>,
    );
    const repeat = within(screen.getByRole("group", { name: "Wiederholung" }));
    expect(repeat.getByRole("button", { name: "Monatlich" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    const field = "Tag im Monat (1–31)";
    expect(screen.getByLabelText(field)).toHaveValue(15);
    fireEvent.click(repeat.getByRole("button", { name: "Wöchentlich" }));
    expect(screen.queryByLabelText(field)).toBeNull();
    fireEvent.click(repeat.getByRole("button", { name: "Monatlich" }));
    for (const invalid of ["", "0", "32", "2.5"]) {
      input(field, invalid);
      fireEvent.click(screen.getByText("Auftragsänderung speichern"));
      expect(save).not.toHaveBeenCalled();
    }
    input(field, "20");
    if (day === 0) fireEvent.click(screen.getByRole("button", { name: "Letzter Kalendertag" }));
    fireEvent.click(screen.getByText("Auftragsänderung speichern"));
    await waitFor(() => expect(close).toHaveBeenCalled());
    expect(save).toHaveBeenCalledWith(
      expect.objectContaining({
        kind: "reviseOrder",
        rule: expect.objectContaining({ monthDays: [day], weekMask: 127, revenueMode: "monthly" }),
        job: expect.objectContaining({ date: first }),
      }),
    );
  },
);

it("restores, adds, removes and validates multiple days, saving one order with one monthly fee", async () => {
  const close = vi.fn();
  const save = vi.fn(async () => ({ ...data, changedOrderId: "original" }));
  const order = {
    id: "period",
    orderId: "original",
    version: 2,
    start: "2027-01-01",
    end: null,
    weekMask: 127,
    monthDay: 1,
    monthDays: [1, 10],
    skipHolidays: false,
    revenueMode: "monthly" as const,
    site: "Praxis",
    task: "Reinigung",
    plan: job.plan,
  };
  render(
    <QueryClientProvider client={new QueryClient()}>
      <JobEditor
        data={{ ...data, employees: [{ ...data.employees[0]!, archived: false }] }}
        order={order}
        mode="plan"
        job={null}
        date="2027-02-02"
        today="2027-01-01"
        onClose={close}
        save={save}
      />
    </QueryClientProvider>,
  );
  const label = (index: number) => (index === 1 ? "" : index + ". ") + "Tag im Monat (1–31)";
  const add = () => fireEvent.click(screen.getByRole("button", { name: "Tag hinzufügen" }));
  expect(screen.getByLabelText(label(2))).toHaveValue(10);
  add();
  expect(screen.getByLabelText(label(3))).toHaveFocus();
  input(label(3), "10");
  fireEvent.click(screen.getByText("Auftragsänderung speichern"));
  expect(save).not.toHaveBeenCalled();
  expect(screen.getAllByText(/jeden Monatstag nur einmal/).length).toBeGreaterThan(0);
  input(label(3), "30");
  add();
  input(label(4), "20");
  fireEvent.click(screen.getByRole("button", { name: "4. Monatstag entfernen" }));
  add();
  input(label(4), "15");
  expect(screen.getByText(/Monatlich am 1., 10., 15. und 30./)).toBeInTheDocument();
  fireEvent.click(screen.getByText("Auftragsänderung speichern"));
  await waitFor(() => expect(close).toHaveBeenCalled());
  expect(save).toHaveBeenCalledWith(
    expect.objectContaining({
      kind: "reviseOrder",
      rule: expect.objectContaining({ monthDays: [1, 10, 15, 30], revenueMode: "monthly" }),
      job: expect.objectContaining({
        date: "2027-02-10",
        plan: expect.objectContaining({ revenue: 500 }),
      }),
    }),
  );
});
