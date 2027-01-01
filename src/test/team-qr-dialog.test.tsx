import type { ComponentType, ReactNode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const loadTeamWorkspace = vi.hoisted(() => vi.fn());
const createReaderAccess = vi.hoisted(() => vi.fn());
const renameTeamReader = vi.hoisted(() => vi.fn());
const resetReaderPassword = vi.hoisted(() => vi.fn());
const deleteReaderAccess = vi.hoisted(() => vi.fn());
const checkAccountAccess = vi.hoisted(() => vi.fn());
const signOut = vi.hoisted(() => vi.fn());
const navigate = vi.hoisted(() => vi.fn());

vi.mock("@/integrations/supabase/client", () => ({ supabase: { auth: { signOut } } }));
vi.mock("@/lib/account-auth", async () => ({
  ...(await vi.importActual<typeof import("@/lib/account-auth")>("@/lib/account-auth")),
  checkAccountAccess,
}));
vi.mock("@/lib/team-access", async () => ({
  ...(await vi.importActual<typeof import("@/lib/team-access")>("@/lib/team-access")),
  loadTeamWorkspace,
  createReaderAccess,
  suggestReaderAlias: async (_branch: string, base: string) => base,
  renameTeamReader,
  resetReaderPassword,
  deleteReaderAccess,
}));
vi.mock("@/components/app-shell", () => ({
  AppShell: ({ children }: { children: ReactNode }) => children,
}));
vi.mock("@tanstack/react-router", () => ({
  createFileRoute: () => (options: { component: ComponentType }) => ({ options }),
  useNavigate: () => navigate,
  Link: ({ children }: { children: ReactNode }) => children,
}));

import { Route } from "@/routes/team";
import { READER_LOGIN_URL } from "@/components/reader-login-qr";

const branchId = "11111111-1111-4111-8111-111111111111";
const readerId = "22222222-2222-4222-8222-222222222222";
const revokedId = "33333333-3333-4333-8333-333333333333";
const workspace = {
  company: { id: "44444444-4444-4444-8444-444444444444", name: "QR Testfirma" },
  branches: [{ id: branchId, name: "Teststandort Nord", city: "Berlin", postal_code: "10115" }],
  readers: [
    {
      user_id: readerId,
      alias: "test.ablesung",
      branch_id: branchId,
      branch_name: "Teststandort Nord",
      active: true,
      must_change_password: false,
      created_at: "2026-12-02T10:00:00Z",
      revoked_at: null,
    },
    {
      user_id: revokedId,
      alias: "entzogen.test",
      branch_id: branchId,
      branch_name: "Teststandort Nord",
      active: false,
      must_change_password: true,
      created_at: "2026-12-02T09:00:00Z",
      revoked_at: "2026-12-02T11:00:00Z",
    },
  ],
};

async function checkHandover(alias: string, password: string) {
  const view = within(screen.getByRole("alertdialog"));
  expect(view.queryByRole("link", { name: "WhatsApp" })).toBeNull();
  fireEvent.click(view.getByRole("button", { name: "Teilen" }));
  expect(view.getByRole("link", { name: "E-Mail mit QR-Code" })).toBeVisible();
  const link = view.getByRole("link", { name: "WhatsApp" }) as HTMLAnchorElement;
  const target = new URL(link.href);
  expect(target.protocol).toBe("whatsapp:");
  expect(target.searchParams.get("text")).toBe(
    `Link öffnen: ${READER_LOGIN_URL}\n\nBenutzername: ${alias}\nKennwort: ${password}`,
  );
  fireEvent.click(view.getByText("QR-Code anzeigen"));
  expect(view.getByRole("heading", { name: "Anmeldung am Handy" })).toBeVisible();
}

function renderTeam() {
  const Component = Route.options.component;
  if (!Component) throw new Error("Team component missing");
  return render(<QueryClientProvider client={new QueryClient()}><Component /></QueryClientProvider>);
}

beforeEach(() => {
  vi.clearAllMocks();
  checkAccountAccess.mockResolvedValue({
    kind: "company_member",
    userId: "55555555-5555-4555-8555-555555555555",
    companyId: workspace.company.id,
    companyName: workspace.company.name,
    role: "leitung",
  });
  loadTeamWorkspace.mockResolvedValue(workspace);
  createReaderAccess.mockResolvedValue({
    userId: "66666666-6666-4666-8666-666666666666",
    alias: "Lena.Mueller.QR-Testfirma.Berlin",
    startPassword: "SyntheticStart!234",
  });
  resetReaderPassword.mockResolvedValue({ userId: readerId, startPassword: "SyntheticReset!234" });
});

afterEach(cleanup);

describe("team QR handover", () => {
  it("reveals the full username only when the name is expanded", async () => {
    loadTeamWorkspace.mockResolvedValue({
      ...workspace,
      readers: [{ ...workspace.readers[0], alias: "Andy.Stachel.Athos.Thale" }],
    });
    renderTeam();
    const name = await screen.findByRole("button", { name: "Andy Stachel" });
    const detail = screen.getByText("Andy.Stachel.Athos.Thale");
    expect(detail).not.toBeVisible();
    fireEvent.click(name);
    expect(detail).toBeVisible();
    fireEvent.click(name);
    expect(detail).not.toBeVisible();
  });

  it("groups readers by branch, sorts by surname and filters by branch ID", async () => {
    const nord = { ...workspace.branches[0], id: revokedId, name: "Nord" };
    const reader = workspace.readers[0];
    loadTeamWorkspace.mockResolvedValue({
      ...workspace,
      branches: [{ ...workspace.branches[0], name: "Innenstadt" }, nord],
      readers: [
        { ...reader, branch_id: nord.id, branch_name: "Nord", alias: "Anna.Abel" },
        { ...reader, branch_name: "Innenstadt", alias: "Andy.Stachel" },
        { ...reader, branch_name: "Innenstadt", user_id: revokedId, alias: "Dirk.Otto" },
      ],
    });
    renderTeam();
    const filter = await screen.findByRole("combobox", { name: "Nach Standort filtern" });
    const names = () =>
      screen
        .getAllByRole("article")
        .map((row) => within(row).getAllByRole("button")[0]!.textContent);
    expect(names()).toEqual(["Dirk Otto", "Andy Stachel", "Anna Abel"]);
    // jsdom does not implement scrolling focused listbox options into view.
    HTMLElement.prototype.scrollIntoView ??= () => {};
    fireEvent.keyDown(filter, { key: "Enter" });
    fireEvent.click(await screen.findByRole("option", { name: "10115 Berlin · Nord" }));
    expect(names()).toEqual(["Anna Abel"]);
    fireEvent.keyDown(filter, { key: "Enter" });
    fireEvent.click(await screen.findByRole("option", { name: "Alle Standorte" }));
    expect(names()).toHaveLength(3);
  });

  it("creates access for the filtered location, including its city in the alias", async () => {
    const west = { id: revokedId, name: "West", city: "Quedlinburg", postal_code: "06484" };
    loadTeamWorkspace.mockResolvedValue({ ...workspace, branches: [...workspace.branches, west] });
    renderTeam();
    const filter = await screen.findByRole("combobox", { name: "Nach Standort filtern" });
    HTMLElement.prototype.scrollIntoView ??= () => {};
    fireEvent.keyDown(filter, { key: "Enter" });
    fireEvent.click(await screen.findByRole("option", { name: /West/ }));
    fireEvent.click(screen.getByRole("button", { name: "Ablesende hinzufügen" }));
    expect(screen.getByRole("combobox")).toHaveTextContent("West");
    fireEvent.change(screen.getByLabelText("Vorname"), { target: { value: "Lena" } });
    fireEvent.change(screen.getByLabelText("Nachname"), { target: { value: "Müller" } });
    await screen.findByText("✓ Verfügbar");
    fireEvent.click(screen.getByRole("button", { name: "Benutzername übernehmen" }));
    expect(createReaderAccess).toHaveBeenCalledWith(
      west.id,
      "Lena.Mueller.QR-Testfirma.Quedlinburg",
    );
    expect(await screen.findByText("Standort West")).toBeVisible();
  });

  it("requires a fresh choice with several unfiltered locations, even after cancellation", async () => {
    const west = { id: revokedId, name: "West", city: "Quedlinburg", postal_code: "06484" };
    loadTeamWorkspace.mockResolvedValue({ ...workspace, branches: [...workspace.branches, west] });
    renderTeam();
    fireEvent.click(await screen.findByRole("button", { name: "Ablesende hinzufügen" }));
    const selector = screen.getByRole("combobox");
    expect(selector).toHaveTextContent("Standort auswählen");
    expect(screen.queryByText(/Bitte ergänzen Sie zuerst den Ort/)).toBeNull();
    HTMLElement.prototype.scrollIntoView ??= () => {};
    fireEvent.keyDown(selector, { key: "Enter" });
    fireEvent.click(await screen.findByRole("option", { name: /West/ }));
    expect(selector).toHaveTextContent("West");
    fireEvent.click(screen.getByRole("button", { name: "Abbrechen" }));
    fireEvent.click(screen.getByRole("button", { name: "Ablesende hinzufügen" }));
    expect(screen.getByRole("combobox")).toHaveTextContent("Standort auswählen");
    expect(screen.getByRole("button", { name: "Benutzername übernehmen" })).toBeDisabled();
    expect(createReaderAccess).not.toHaveBeenCalled();
  });

  it("edits a display name, handles a failed save and reloads the team with its original login", async () => {
    const reader = workspace.readers[0]!;
    const changed = { ...reader, display_name: "Mara Weiß-König" };
    renameTeamReader.mockRejectedValueOnce(new Error("Speichern fehlgeschlagen.")).mockImplementationOnce(async () => {
      loadTeamWorkspace.mockResolvedValue({ ...workspace, readers: [changed, workspace.readers[1]!] });
    });
    renderTeam();
    const edit = await screen.findByRole("button", { name: "test ablesung bearbeiten" });
    fireEvent.click(edit);
    let dialog = within(screen.getByRole("dialog"));
    expect(dialog.getByLabelText("Name")).toHaveValue("test ablesung");
    expect(dialog.getByRole("button", { name: "Speichern" })).toBeDisabled();
    fireEvent.change(dialog.getByLabelText("Name"), { target: { value: "Anderer Name" } });
    fireEvent.click(dialog.getByRole("button", { name: "Abbrechen" }));
    expect(renameTeamReader).not.toHaveBeenCalled();
    fireEvent.click(edit);
    dialog = within(screen.getByRole("dialog"));
    const field = dialog.getByLabelText("Name");
    fireEvent.change(field, { target: { value: "   " } });
    expect(dialog.getByRole("button", { name: "Speichern" })).toBeDisabled();
    fireEvent.change(field, { target: { value: "  Mara Weiß-König  " } });
    fireEvent.click(dialog.getByRole("button", { name: "Speichern" }));
    expect(await dialog.findByRole("alert")).toHaveTextContent("Speichern fehlgeschlagen");
    fireEvent.click(dialog.getByRole("button", { name: "Speichern" }));
    expect(renameTeamReader).toHaveBeenLastCalledWith(workspace.company.id, reader, changed.display_name);
    fireEvent.click(await screen.findByRole("button", { name: changed.display_name }));
    expect(screen.getByText(reader.alias)).toBeVisible();
    expect(screen.queryByRole("button", { name: "entzogen test bearbeiten" })).toBeNull();
    expect(resetReaderPassword).not.toHaveBeenCalled();
  });

  it("omits sharing actions from existing readers and confirms deletion", async () => {
    renderTeam();
    const remove = (await screen.findAllByRole("button", { name: "Löschen" }))[1]!;
    expect(screen.queryByRole("button", { name: "Anmeldedaten teilen" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Handy-QR" })).toBeNull();
    fireEvent.click(remove);
    fireEvent.click(screen.getByRole("button", { name: "Abbrechen" }));
    expect(deleteReaderAccess).not.toHaveBeenCalled();
    fireEvent.click(remove);
    fireEvent.click(screen.getByRole("button", { name: "Endgültig löschen" }));
    await waitFor(() => expect(deleteReaderAccess).toHaveBeenCalledWith(workspace.readers[1]));
  });

  it("shows the same safe QR directly after synthetic creation", async () => {
    renderTeam();
    fireEvent.click(await screen.findByRole("button", { name: "Ablesende hinzufügen" }));
    fireEvent.change(screen.getByLabelText("Vorname"), { target: { value: "Lena" } });
    fireEvent.change(screen.getByLabelText("Nachname"), { target: { value: "Müller" } });
    await screen.findByText("✓ Verfügbar");
    fireEvent.click(screen.getByRole("button", { name: "Benutzername übernehmen" }));

    expect(await screen.findByText("SyntheticStart!234")).toBeVisible();
    await checkHandover("Lena.Mueller.QR-Testfirma.Berlin", "SyntheticStart!234");
    expect(createReaderAccess).toHaveBeenCalledWith(branchId, "Lena.Mueller.QR-Testfirma.Berlin");
  });

  it("keeps the start password visible if copying is denied and clears feedback on retry", async () => {
    const clipboard = Object.getOwnPropertyDescriptor(navigator, "clipboard");
    const writeText = vi
      .fn()
      .mockRejectedValueOnce(new Error("blocked"))
      .mockResolvedValueOnce(undefined);
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });
    try {
      renderTeam();
      fireEvent.click(await screen.findByRole("button", { name: "Kennwort neu vergeben" }));
      const copy = await screen.findByRole("button", { name: "Kennwort kopieren" });
      fireEvent.click(copy);
      expect(await screen.findByRole("alert")).toHaveTextContent("manuell kopieren");
      expect(screen.getByText("SyntheticReset!234")).toBeVisible();
      fireEvent.click(copy);
      expect(await screen.findByRole("button", { name: "Kennwort kopiert" })).toBeVisible();
      expect(screen.queryByRole("alert")).toBeNull();
      expect(writeText).toHaveBeenLastCalledWith("SyntheticReset!234");
      expect(resetReaderPassword).toHaveBeenCalledOnce();
    } finally {
      if (clipboard) Object.defineProperty(navigator, "clipboard", clipboard);
      else Reflect.deleteProperty(navigator, "clipboard");
    }
  });

  it("shows the QR after reset and only the remaining team actions", async () => {
    renderTeam();
    fireEvent.click(await screen.findByRole("button", { name: "Kennwort neu vergeben" }));
    expect(await screen.findByText("SyntheticReset!234")).toBeVisible();
    await checkHandover("test.ablesung", "SyntheticReset!234");
    expect(resetReaderPassword).toHaveBeenCalledWith(readerId);
    fireEvent.click(screen.getByRole("button", { name: "Fertig" }));

    expect(screen.queryByRole("button", { name: "Zugriff entziehen" })).toBeNull();
  });
});
