import { toast } from "sonner";
import type { ComponentType, ReactNode } from "react";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const loadReaderWorkspace = vi.hoisted(() => vi.fn());
const ensureReaderPasswordChangeSession = vi.hoisted(() => vi.fn());
const completeReaderPasswordChange = vi.hoisted(() => vi.fn());
const saveReaderReading = vi.hoisted(() => vi.fn());
const checkAccountAccess = vi.hoisted(() => vi.fn());
const updateUser = vi.hoisted(() => vi.fn());
const signOut = vi.hoisted(() => vi.fn());
const navigate = vi.hoisted(() => vi.fn());

const latestReceived = vi.hoisted(() => vi.fn());
vi.mock("@/lib/live-reading", () => ({ recentReceived: async () => [], latestReceived }));
vi.mock("@/integrations/supabase/client", () => ({ supabase: { auth: { updateUser, signOut } } }));
vi.mock("@/lib/account-auth", async () => ({
  ...(await vi.importActual<typeof import("@/lib/account-auth")>("@/lib/account-auth")),
  checkAccountAccess,
}));
vi.mock("@/lib/reader-workspace", async () => ({
  ...(await vi.importActual<typeof import("@/lib/reader-workspace")>("@/lib/reader-workspace")),
  loadReaderWorkspace,
  ensureReaderPasswordChangeSession,
  completeReaderPasswordChange,
  saveReaderReading,
}));
vi.mock("@/components/app-shell", () => ({
  AppShell: ({ children }: { children: ReactNode }) => children,
}));
vi.mock("@tanstack/react-router", () => ({
  createFileRoute: () => (options: { component: ComponentType }) => ({ options }),
  useNavigate: () => navigate,
  Link: ({ children }: { children: ReactNode }) => children,
}));

import { Route } from "@/routes/ablesung";
import { ReaderRefreshError } from "@/lib/reader-workspace";

const branchId = "11111111-1111-4111-8111-111111111111";
const workspace = {
  company: { id: "44444444-4444-4444-8444-444444444444", name: "Leser Testfirma" },
  branch: { id: branchId, name: "Eigene Teststandort", city: null },
  alias: "test.ablesung",
  must_change_password: true,
  materials: [],
  readings: [],
};
const completedWorkspace = { ...workspace, must_change_password: false };

function renderReader() {
  const Component = Route.options.component;
  if (!Component) throw new Error("Reader component missing");
  return render(<Component />);
}

beforeEach(() => {
  vi.clearAllMocks();
  latestReceived.mockResolvedValue(null);
  checkAccountAccess.mockResolvedValue({
    kind: "company_member",
    userId: "22222222-2222-4222-8222-222222222222",
    companyId: workspace.company.id,
    companyName: workspace.company.name,
    role: "filialleiter",
  });
  ensureReaderPasswordChangeSession.mockResolvedValue(undefined);
  completeReaderPasswordChange.mockResolvedValue(undefined);
  saveReaderReading.mockResolvedValue(undefined);
  updateUser.mockResolvedValue({ error: null });
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe("simulated reader password and branch flow", () => {
  it("updates idle capture time and freezes the first input across a failed save and retry", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-15T13:00:59+01:00"));
    loadReaderWorkspace.mockResolvedValue(completedWorkspace);
    await act(async () => {
      renderReader();
    });
    const time = screen.getByLabelText(/Abgelesen am/);
    const value = screen.getByLabelText(/Zählerstand/);
    const save = screen.getByRole("button", { name: "Ablesung speichern" });
    expect(time).toHaveValue("2026-12-15T13:00");
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1_000);
    });
    expect(time).toHaveValue("2026-12-15T13:01");
    vi.setSystemTime(new Date("2026-12-15T13:15:00+01:00"));
    await act(async () => {
      fireEvent(document, new Event("visibilitychange"));
    });
    expect(time).toHaveValue("2026-12-15T13:15");

    // Simulate a suspended timer. The first input must still use the real minute.
    vi.setSystemTime(new Date("2026-12-15T13:30:00+01:00"));
    fireEvent.change(value, { target: { value: "111" } });
    expect(time).toHaveValue("2026-12-15T13:30");
    vi.setSystemTime(new Date("2026-12-15T13:37:00+01:00"));
    fireEvent.change(value, { target: { value: "111,25" } });
    saveReaderReading.mockRejectedValueOnce(new Error("Verbindung unterbrochen"));
    await act(async () => {
      fireEvent.click(save);
    });
    expect(time).toHaveValue("2026-12-15T13:30");
    vi.setSystemTime(new Date("2026-12-15T13:39:00+01:00"));
    await act(async () => {
      fireEvent.click(save);
    });
    expect(saveReaderReading).toHaveBeenCalledTimes(2);
    for (const [payload] of saveReaderReading.mock.calls) {
      expect(payload).toMatchObject({ recordedAt: "2026-12-15T13:30", value: "111,25" });
    }
    expect(value).toHaveValue("");
    expect(time).toHaveValue("2026-12-15T13:39");
  });

  it("preserves a manually chosen date across tabs, categories and clock changes", async () => {
    vi.setSystemTime(new Date("2026-12-15T14:00:00+01:00"));
    loadReaderWorkspace.mockResolvedValue(completedWorkspace);
    renderReader();
    const time = await screen.findByLabelText(/Abgelesen am/);
    fireEvent.change(time, { target: { value: "2026-12-14T06:00" } });
    fireEvent.click(screen.getByRole("tab", { name: "Verlauf" }));
    vi.setSystemTime(new Date("2026-12-15T14:15:00+01:00"));
    fireEvent.click(screen.getByRole("tab", { name: "Erfassen" }));
    fireEvent.click(screen.getByRole("button", { name: "Wasser" }));
    fireEvent.change(screen.getByLabelText(/Zählerstand/), { target: { value: "11,5" } });
    expect(time).toHaveValue("2026-12-14T06:00");
    const save = screen.getByRole("button", { name: "Ablesung speichern" });
    await waitFor(() => expect(save).toBeEnabled());
    fireEvent.click(save);
    await waitFor(() => expect(time).toHaveValue("2026-12-15T14:15"));
    expect(saveReaderReading).toHaveBeenCalledWith(
      expect.objectContaining({ recordedAt: "2026-12-14T06:00", readingType: "wasser" }),
    );
  });

  it("blocks further edits and duplicate saves while the request is pending", async () => {
    loadReaderWorkspace.mockResolvedValue(completedWorkspace);
    let finish!: () => void;
    saveReaderReading.mockReturnValueOnce(
      new Promise<void>((resolve) => {
        finish = resolve;
      }),
    );
    renderReader();
    const value = await screen.findByLabelText(/Zählerstand/);
    const note = screen.getByLabelText(/Notiz/);
    const save = screen.getByRole("button", { name: "Ablesung speichern" });
    fireEvent.change(value, { target: { value: "111" } });
    fireEvent.change(note, { target: { value: "Strom" } });
    await waitFor(() => expect(save).toBeEnabled());
    fireEvent.click(save);
    fireEvent.submit(save.closest("form")!);
    expect(saveReaderReading).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("button", { name: "Wasser" })).toBeDisabled();
    expect(value).toBeDisabled();
    expect(note).toBeDisabled();
    expect(screen.getByLabelText(/Abgelesen am/)).toBeDisabled();
    finish();
    await waitFor(() => expect(value).toBeEnabled());
    expect(value).toHaveValue("");
    expect(note).toHaveValue("");
    fireEvent.change(note, { target: { value: "Stromzähler" } });
    fireEvent.click(screen.getByRole("button", { name: "Wasser" }));
    expect(note).toHaveValue("");
  });

  it("keeps a reader's draft through a failed refresh but rechecks the previous ID", async () => {
    loadReaderWorkspace.mockResolvedValue(completedWorkspace);
    const first = { id: "original", value: 120, unit: "kWh", recorded_at: "2026-12-01T10:00:00Z" };
    latestReceived.mockResolvedValue(first);
    renderReader();
    const value = await screen.findByLabelText(/Zählerstand/);
    await waitFor(() => expect(latestReceived).toHaveBeenCalled());
    fireEvent.change(value, { target: { value: "777" } });
    fireEvent.change(screen.getByLabelText(/Notiz/), { target: { value: "Testentwurf" } });
    const date = screen.getByLabelText<HTMLInputElement>(/Abgelesen am/).value;
    loadReaderWorkspace.mockRejectedValueOnce(new ReaderRefreshError("Verbindung unterbrochen"));
    fireEvent(window, new Event("focus"));
    const retry = await screen.findByRole("button", { name: "Erneut prüfen" });
    expect(screen.queryByLabelText(/Zählerstand/)).toBeNull();
    latestReceived.mockResolvedValue({ ...first, id: "other", value: 250 });
    fireEvent.click(retry);
    expect(await screen.findByLabelText(/Zählerstand/)).toHaveValue("777");
    expect(screen.getByLabelText(/Notiz/)).toHaveValue("Testentwurf");
    expect(screen.getByLabelText(/Abgelesen am/)).toHaveValue(date);
    expect(await screen.findByRole("button", { name: "Stand geprüft" })).toBeVisible();
    expect(screen.getByRole("button", { name: "Ablesung speichern" })).toBeDisabled();
    expect(saveReaderReading).not.toHaveBeenCalled();
  });

  it("drops a draft after revocation or reassignment", async () => {
    loadReaderWorkspace.mockResolvedValue(completedWorkspace);
    renderReader();
    const value = await screen.findByLabelText(/Zählerstand/);
    fireEvent.change(value, { target: { value: "999" } });
    loadReaderWorkspace.mockRejectedValueOnce(new Error("Zugang gesperrt"));
    fireEvent(window, new Event("focus"));
    const retry = await screen.findByRole("button", { name: "Erneut prüfen" });
    expect(screen.queryByLabelText(/Zählerstand/)).toBeNull();
    fireEvent.click(retry);
    const reset = await screen.findByLabelText(/Zählerstand/);
    expect(reset).toHaveValue("");
    fireEvent.change(reset, { target: { value: "123" } });
    loadReaderWorkspace.mockResolvedValue({
      ...completedWorkspace,
      branch: { id: "west", name: "West", city: null },
    });
    fireEvent(window, new Event("focus"));
    await screen.findByText("West", { exact: true });
    expect(screen.getByLabelText(/Zählerstand/)).toHaveValue("");
  });

  it("hides the opening reading but keeps its ID for concurrent saves", async () => {
    vi.setSystemTime(new Date("2026-12-15T12:00:00Z"));
    const opening = {
      id: "opening",
      reading_type: "strom",
      value: 321,
      unit: "kWh",
      recorded_at: "2025-10-31T22:59:59Z",
    };
    latestReceived.mockResolvedValue(opening);
    loadReaderWorkspace.mockResolvedValue({ ...completedWorkspace, readings: [opening] });
    renderReader();
    const date = await screen.findByLabelText(/Abgelesen am/);
    const save = screen.getByRole("button", { name: "Ablesung speichern" });
    await waitFor(() => expect(latestReceived).toHaveBeenCalled());
    fireEvent.change(date, { target: { value: "2025-10-20T08:00" } });
    fireEvent.change(screen.getByLabelText(/Zählerstand/), { target: { value: "400" } });
    expect(save).toBeDisabled();
    expect(screen.getByRole("alert")).toHaveTextContent("14 Kalendermonate");
    fireEvent.change(date, { target: { value: "2026-12-14T08:00" } });
    await waitFor(() => expect(save).toBeEnabled());
    expect(screen.queryByText(/Zuletzt eingegangen/)).toBeNull();
    fireEvent.click(save);
    expect(saveReaderReading).toHaveBeenCalledWith(
      expect.objectContaining({ previousId: opening.id }),
    );
    fireEvent.click(screen.getByRole("tab", { name: "Verlauf" }));
    expect(await screen.findByText(/keine Ablesungen gespeichert/)).toBeVisible();
  });

  it("verifies session, changes password and records only the assigned branch", async () => {
    const success = vi.spyOn(toast, "success");
    loadReaderWorkspace.mockResolvedValueOnce(workspace).mockResolvedValue(completedWorkspace);
    renderReader();

    fireEvent.change(await screen.findByLabelText("Eigenes Kennwort"), {
      target: { value: "SyntheticOwn!234567" },
    });
    fireEvent.change(screen.getByLabelText("Kennwort wiederholen"), {
      target: { value: "SyntheticOwn!234567" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Kennwort speichern & weiter" }));

    expect(await screen.findByText("Eigene Teststandort", { exact: true })).toBeVisible();
    expect(success).toHaveBeenCalledWith(
      "Gespeichert",
      expect.objectContaining({ duration: 2000 }),
    );
    expect(ensureReaderPasswordChangeSession).toHaveBeenCalledTimes(1);
    expect(updateUser).toHaveBeenCalledWith({ password: "SyntheticOwn!234567" });
    expect(completeReaderPasswordChange).toHaveBeenCalledTimes(1);
    expect(ensureReaderPasswordChangeSession.mock.invocationCallOrder[0]).toBeLessThan(
      updateUser.mock.invocationCallOrder[0]!,
    );
    expect(updateUser.mock.invocationCallOrder[0]).toBeLessThan(
      completeReaderPasswordChange.mock.invocationCallOrder[0]!,
    );
    success.mockClear();

    fireEvent.change(screen.getByLabelText(/Zählerstand/), { target: { value: "123,45" } });
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Ablesung speichern" })).toBeEnabled(),
    );
    fireEvent.click(screen.getByRole("button", { name: "Ablesung speichern" }));
    await waitFor(() =>
      expect(success).toHaveBeenCalledWith(
        "Gespeichert",
        expect.objectContaining({ duration: 2000 }),
      ),
    );
    expect(navigate).not.toHaveBeenCalled();
    expect(screen.getByLabelText(/Zählerstand/)).toBeVisible();
    success.mockRestore();
    expect(saveReaderReading).toHaveBeenCalledWith(
      expect.objectContaining({ branchId, readingType: "strom", unit: "kWh", value: "123,45" }),
    );
  });

  it("keeps save disabled for invalid values and labels material quantities with their unit", async () => {
    loadReaderWorkspace.mockResolvedValue({
      ...completedWorkspace,
      materials: [
        { id: "paper", name: "Papierhandtücher", unit: "Packungen" },
        { id: "soap", name: "Spülmittel", unit: "Flaschen" },
      ],
    });
    renderReader();

    const stand = await screen.findByLabelText(/Zählerstand/);
    const save = screen.getByRole("button", { name: "Ablesung speichern" });
    for (const value of ["", "abc", "-1"]) {
      fireEvent.change(stand, { target: { value } });
      expect(save).toBeDisabled();
    }
    fireEvent.submit(save.closest("form")!);
    expect(saveReaderReading).not.toHaveBeenCalled();

    fireEvent.change(stand, { target: { value: "12,5" } });
    await waitFor(() => expect(save).toBeEnabled());

    fireEvent.click(screen.getByRole("button", { name: "Betriebsmittel" }));
    expect(screen.getByLabelText(/^Menge/)).toBeVisible();
    expect(save).toBeDisabled();
    const material = screen.getByLabelText(/^Betriebsmittel/);
    fireEvent.change(material, { target: { value: "paper" } });
    expect(screen.getByLabelText(/^Menge in Packungen/)).toBeVisible();
    fireEvent.change(material, { target: { value: "soap" } });
    expect(screen.getByLabelText(/^Menge in Flaschen/)).toBeVisible();
    fireEvent.change(screen.getByLabelText(/^Menge in Flaschen/), { target: { value: "1,5" } });
    expect(save).toBeDisabled();
    expect(screen.getByLabelText(/^Menge in Flaschen/)).toHaveAccessibleDescription(/ganze/i);
    fireEvent.change(screen.getByLabelText(/^Menge in Flaschen/), { target: { value: "0" } });
    await waitFor(() => expect(save).toBeEnabled());
  });

  it("blocks an old pre-reset session before Auth is changed", async () => {
    loadReaderWorkspace.mockResolvedValue(workspace);
    ensureReaderPasswordChangeSession.mockRejectedValue(
      new Error("Bitte melden Sie sich nach dem Reset neu mit dem Startkennwort an."),
    );
    renderReader();
    fireEvent.change(await screen.findByLabelText("Eigenes Kennwort"), {
      target: { value: "SyntheticOwn!234567" },
    });
    fireEvent.change(screen.getByLabelText("Kennwort wiederholen"), {
      target: { value: "SyntheticOwn!234567" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Kennwort speichern & weiter" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("neu mit dem Startkennwort");
    expect(updateUser).not.toHaveBeenCalled();
    expect(completeReaderPasswordChange).not.toHaveBeenCalled();
  });

  it("does not show capture after simulated revocation", async () => {
    loadReaderWorkspace.mockRejectedValue(new Error("Ihr Standortzugriff ist nicht aktiv."));
    renderReader();
    expect(await screen.findByRole("alert")).toHaveTextContent("Standortzugriff ist nicht aktiv");
    expect(screen.queryByRole("button", { name: "Ablesung speichern" })).not.toBeInTheDocument();
  });
});

it("retains a separate draft per meter and article when another item is saved", async () => {
  vi.setSystemTime(new Date("2026-12-15T12:00:00Z"));
  loadReaderWorkspace.mockResolvedValue({
    ...completedWorkspace,
    materials: [
      { id: "paper", name: "Papier", unit: "Packungen" },
      { id: "soap", name: "Spülmittel", unit: "Flaschen" },
    ],
  });
  renderReader();
  const amount = await screen.findByPlaceholderText("Aktueller Stand");
  const change = (field: HTMLElement, value: string) =>
    fireEvent.change(field, { target: { value } });
  const tab = (name: string) => fireEvent.click(screen.getByRole("button", { name }));
  change(amount, "1.675,33");
  change(screen.getByLabelText(/Notiz/), "Keller");
  tab("Betriebsmittel");
  const item = screen.getByLabelText(/^Betriebsmittel/);
  change(item, "paper");
  change(screen.getByLabelText(/Menge in Packungen/), "17");
  change(screen.getByLabelText(/Notiz/), "zweite Kiste");
  change(item, "soap");
  change(screen.getByLabelText(/Menge in Flaschen/), "8");
  const save = screen.getByRole("button", { name: "Ablesung speichern" });
  await waitFor(() => expect(save).toBeEnabled());
  fireEvent.click(save);
  await waitFor(() => expect(screen.getByLabelText(/Menge in Flaschen/)).toHaveValue(""));
  change(item, "paper");
  expect(screen.getByLabelText(/Menge in Packungen/)).toHaveValue("17");
  expect(screen.getByLabelText(/Notiz/)).toHaveValue("zweite Kiste");
  tab("Strom");
  expect(screen.getByPlaceholderText("Aktueller Stand")).toHaveValue("1.675,33");
  expect(screen.getByLabelText(/Notiz/)).toHaveValue("Keller");
  expect(saveReaderReading).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({ materialId: "soap", value: "8", note: "" }),
  );
});

it.each([{ value: 1767.9 }, { recorded_at: "2026-12-14T07:00:00Z" }])(
  "asks for review when a correction keeps the same ID (%j)",
  async (patch) => {
    vi.setSystemTime(new Date("2026-12-15T12:00:00Z"));
    const first = { id: "same", value: 1676.3, unit: "kWh", recorded_at: "2026-12-14T06:00:00Z" };
    latestReceived.mockResolvedValue(first);
    loadReaderWorkspace.mockResolvedValue(completedWorkspace);
    renderReader();
    await screen.findByText("1.676,3 kWh");
    fireEvent.change(screen.getByLabelText(/Zählerstand/), { target: { value: "1.677,99" } });
    latestReceived.mockResolvedValue({ ...first, ...patch });
    fireEvent(document, new Event("visibilitychange"));
    const review = await screen.findByRole("button", { name: "Stand geprüft" });
    const save = screen.getByRole("button", { name: "Ablesung speichern" });
    expect(save).toBeDisabled();
    expect(saveReaderReading).not.toHaveBeenCalled();
    fireEvent.click(review);
    expect(save).toBeEnabled();
  },
);

it("explains invalid local time before submit and requires explicit manual overlap resolution", async () => {
  vi.setSystemTime(new Date("2026-12-15T12:00:00Z"));
  loadReaderWorkspace.mockResolvedValue(completedWorkspace);
  renderReader();
  const date = await screen.findByLabelText(/Abgelesen am/);
  const save = screen.getByRole("button", { name: "Ablesung speichern" });
  fireEvent.change(screen.getByLabelText(/Zählerstand/), { target: { value: "100" } });
  for (const [value, message] of [
    ["", "Datum"],
    ["2026-12-15T13:01", "Zukunft"],
    ["2026-03-29T02:30", "Zeitumstellung"],
    ["2026-10-25T02:30", "zweimal"],
  ] as const) {
    fireEvent.change(date, { target: { value } });
    expect(screen.getByRole("alert")).toHaveTextContent(message);
    expect(save).toBeDisabled();
  }
  fireEvent.change(screen.getByLabelText("Zeitumstellung"), { target: { value: "second" } });
  await waitFor(() => expect(save).toBeEnabled());
  fireEvent.click(save);
  await waitFor(() =>
    expect(saveReaderReading).toHaveBeenCalledWith(
      expect.objectContaining({ occurrence: "second" }),
    ),
  );
});
