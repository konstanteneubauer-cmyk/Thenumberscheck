import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { StaffSection } from "@/components/jobs/staff";
import { AdminCompanyContext, type AdminCompanyView } from "@/components/admin-company-view";
import type { JobData } from "@/lib/jobs";

const useJobs = vi.hoisted(() => vi.fn());
const save = vi.fn();
vi.mock("@/hooks/use-jobs", () => ({ useJobs }));
vi.mock("@tanstack/react-router", () => ({
  Link: ({ children }: { children: ReactNode }) => children,
}));

const reader = {
  user_id: "reader",
  active: true,
  alias: "Mia.Berg.Firma.Harz",
  branch_name: "West",
  branch_id: "west",
  must_change_password: false,
  created_at: null,
  revoked_at: null,
};
const employee = {
  id: "staff",
  name: "Anna Wolf",
  role: "Reinigung",
  readerId: null,
  rate: 41,
  archived: false,
  version: 3,
};
const data: JobData = {
  companyId: "company",
  config: null,
  configVersion: 0,
  rate: null,
  employees: [],
  jobs: [],
};

beforeEach(() => {
  vi.clearAllMocks();
  useJobs.mockReturnValue({ data, save });
});
afterEach(cleanup);

const owner = {
  userId: "owner",
  companyId: "company",
  companyName: "Test",
  path: "/team",
  canReadJobs: true,
};

function renderStaff(view: AdminCompanyView | null) {
  render(
    <AdminCompanyContext.Provider value={view}>
      <StaffSection
        companyId="company"
        readers={[reader, { ...reader, user_id: "old", active: false, alias: "Old.Name" }]}
      />
    </AdminCompanyContext.Provider>,
  );
  expect(useJobs).not.toHaveBeenCalled();
}

function open(view: AdminCompanyView | null = null) {
  renderStaff(view);
  fireEvent.click(screen.getByRole("button", { name: /Mitarbeitende und Kosten/ }));
  expect(useJobs).toHaveBeenCalledWith("company");
}

it.each([
  { ...owner, canReadJobs: false },
  { ...owner, companyId: "other" },
])("hides staff and never fetches rates outside the authorized owner scope", (view) => {
  renderStaff(view);
  expect(screen.queryByRole("button", { name: /Mitarbeitende und Kosten/ })).toBeNull();
});

it("shows individual and missing rates to the owner without any staff actions", () => {
  const second = { ...employee, name: "Mia Berg", id: "staff2", rate: null };
  useJobs.mockReturnValue({ data: { ...data, employees: [employee, second], rate: 30 }, save });
  open(owner);
  expect(screen.getByText("Anna Wolf")).toBeVisible();
  expect(screen.getByText("41,00 € / h")).toBeVisible();
  expect(screen.queryByText("30,00 € / h")).toBeNull();
  expect(screen.getByText("Kosten noch festlegen")).toBeVisible();
  expect(screen.queryByRole("button", { name: /hinzufügen|bearbeiten/i })).toBeNull();
  expect(screen.queryByRole("textbox")).toBeNull();
  expect(save).not.toHaveBeenCalled();
});

it("requires an hourly cost and saves it without a login", async () => {
  open();
  fireEvent.click(screen.getByRole("button", { name: "Mitarbeitende hinzufügen" }));
  fireEvent.change(screen.getByLabelText("Name"), { target: { value: " Anna Wolf " } });
  fireEvent.click(screen.getByRole("button", { name: "Speichern" }));
  expect(save).not.toHaveBeenCalled();
  expect(screen.queryByRole("radio", { name: "Pauschale je Einsatz" })).toBeNull();
  expect(screen.queryByLabelText("Personalkosten je Einsatz (€)")).toBeNull();
  expect(screen.getByLabelText("Kosten je Stunde")).toBeChecked();
  fireEvent.change(screen.getByLabelText("Personalkosten pro Stunde (€)"), {
    target: { value: "60" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Speichern" }));
  expect(save).toHaveBeenCalledWith({
    kind: "employee",
    employee: expect.objectContaining({
      name: "Anna Wolf",
      readerId: null,
      rate: 60,
      pay: null,
    }),
  });
  await waitFor(() => expect(screen.queryByLabelText("Name")).toBeNull());
});
it("requires a new hourly amount when editing a legacy fixed fee", async () => {
  const legacy = { ...employee, rate: 60, pay: { mode: "flat", amount: 60 } };
  useJobs.mockReturnValue({ data: { ...data, employees: [legacy] }, save });
  open();
  expect(screen.queryByText("60,00 € / h")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: employee.name + " bearbeiten" }));
  const hourly = screen.getByLabelText("Personalkosten pro Stunde (€)");
  expect(hourly).toHaveValue("");
  fireEvent.click(screen.getByRole("button", { name: "Speichern" }));
  expect(save).not.toHaveBeenCalled();
  fireEvent.change(hourly, { target: { value: "25,50" } });
  fireEvent.click(screen.getByRole("button", { name: "Speichern" }));
  expect(save).toHaveBeenCalledWith({
    kind: "employee",
    employee: { ...employee, rate: 25.5, pay: null },
  });
  await waitFor(() => expect(screen.queryByLabelText("Name")).toBeNull());
});

it("imports an active reader, rejects invalid rates and preserves an explicit override", async () => {
  open();
  fireEvent.click(screen.getByRole("button", { name: "Mitarbeitende hinzufügen" }));
  HTMLElement.prototype.scrollIntoView ??= () => {};
  fireEvent.keyDown(screen.getByRole("combobox"), { key: "Enter" });
  expect(screen.queryByText(/Old Name/)).toBeNull();
  fireEvent.click(await screen.findByRole("option", { name: /Mia Berg/ }));
  expect(screen.getByLabelText("Name")).toHaveValue("Mia Berg");
  fireEvent.click(screen.getByLabelText("Kosten je Stunde"));
  const amount = screen.getByLabelText(/Personalkosten pro Stunde/);
  const submit = screen.getByRole("button", { name: "Speichern" });
  for (const value of ["0", "-1", "abc", "23,001", "1000001"]) {
    fireEvent.change(amount, { target: { value } });
    fireEvent.click(submit);
    expect(screen.getByRole("alert")).toBeVisible();
    expect(save).not.toHaveBeenCalled();
  }
  fireEvent.change(amount, { target: { value: "38,50" } });
  expect(screen.queryByRole("alert")).toBeNull();
  fireEvent.click(submit);
  expect(save).toHaveBeenCalledWith({
    kind: "employee",
    employee: expect.objectContaining({ name: "Mia Berg", readerId: "reader", rate: 38.5 }),
  });
  await waitFor(() => expect(screen.queryByLabelText("Name")).toBeNull());
});

it("retains personal costs when archiving and keeps the edit on failed saves", async () => {
  useJobs.mockReturnValue({ data: { ...data, employees: [employee], rate: 30 }, save });
  save.mockRejectedValueOnce(new Error("Konflikt"));
  open();
  fireEvent.click(screen.getByRole("button", { name: "Anna Wolf bearbeiten" }));
  fireEvent.click(screen.getByLabelText(/Archivieren/));
  fireEvent.click(screen.getByRole("button", { name: "Speichern" }));
  expect(save).toHaveBeenCalledWith({
    kind: "employee",
    employee: { ...employee, pay: null, archived: true },
  });
  expect(await screen.findByRole("alert")).toHaveTextContent("Konflikt");
  expect(screen.getByLabelText("Name")).toHaveValue("Anna Wolf");
});

it("fails closed for mismatched company results", () => {
  useJobs.mockReturnValue({ data: { ...data, companyId: "other", employees: [employee] }, save });
  open();
  expect(screen.queryByText(employee.name)).toBeNull();
  expect(screen.getByRole("alert")).toBeVisible();
});

it("saves a corrected staff name on the same record with its rate, access and revision", async () => {
  useJobs.mockReturnValue({ data: { ...data, employees: [employee] }, save });
  open();
  fireEvent.click(screen.getByRole("button", { name: employee.name + " bearbeiten" }));
  fireEvent.change(screen.getByLabelText("Name"), { target: { value: " Lina Groß " } });
  fireEvent.click(screen.getByRole("button", { name: "Speichern" }));
  expect(save).toHaveBeenCalledWith({
    kind: "employee",
    employee: { ...employee, pay: null, name: "Lina Groß" },
  });
  await waitFor(() => expect(screen.queryByLabelText("Name")).toBeNull());
});
