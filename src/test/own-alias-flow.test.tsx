import { Toaster } from "@/components/ui/sonner";
import type { ComponentType, ReactNode } from "react";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const auth = vi.hoisted(() => ({
  signInWithPassword: vi.fn(),
  signOut: vi.fn(),
  resend: vi.fn(),
  resetPasswordForEmail: vi.fn(),
  signUp: vi.fn(),
}));
const rpc = vi.hoisted(() => vi.fn());
const checkAccountAccessMock = vi.hoisted(() => vi.fn());
const navigateMock = vi.hoisted(() => vi.fn());

vi.mock("@/integrations/supabase/client", () => ({ supabase: { auth, rpc } }));
vi.mock("@/lib/account-auth", async () => {
  const actual = await vi.importActual<typeof import("@/lib/account-auth")>("@/lib/account-auth");
  return {
    ...actual,
    checkAccountAccess: checkAccountAccessMock,
  };
});
vi.mock("@/components/app-shell", () => ({ AppShell: ({ children }: { children: ReactNode }) => children }));
vi.mock("@/components/cloud-workspace", () => ({
  AccessStatusCard: ({
    children,
    onSignOut,
  }: {
    children?: ReactNode;
    onSignOut: () => void;
  }) => (
    <div>
      <span>Statuskarte</span>
      {children}
      <button type="button" onClick={onSignOut}>Abmelden</button>
    </div>
  ),
}));
vi.mock("@tanstack/react-router", async (importOriginal) => ({
  ...await importOriginal<typeof import("@tanstack/react-router")>(),
  createFileRoute: () => (options: { component: ComponentType }) => ({ options, useSearch: () => ({}) }),
  useNavigate: () => navigateMock,
  Link: ({ children }: { children: ReactNode }) => children,
}));

import { Route } from "@/routes/anmelden";
import { Route as SettingsRoute } from "@/routes/einstellungen";
import { OwnAliasPanel } from "@/components/own-alias-panel";

const leader = { kind: "company_member", role: "leitung", userId: "u1", companyId: "c1", companyName: "Athos" };

function renderAnmelden() {
  const Component = Route.options.component;
  if (!Component) throw new Error("Login component missing");
  return render(<Component />);
}

afterEach(cleanup);
beforeEach(() => {
  vi.clearAllMocks();
  checkAccountAccessMock.mockResolvedValue({ kind: "anonymous" });
  auth.signOut.mockResolvedValue({ error: null });
  rpc.mockResolvedValue({ data: { alias: null, requested_alias: null }, error: null });
});

describe("self-selectable login alias flows", () => {
  it("offers login and password recovery without a personal alias editor", async () => {
    renderAnmelden();
    await screen.findByLabelText("E-Mail oder Benutzername");
    expect(screen.getByRole("button", { name: "Passwort vergessen?" })).toBeVisible();
    expect(screen.queryByRole("button", { name: "Benutzernamen festlegen" })).toBeNull();
  });

  it.each([
    [{ kind: "anonymous" }, "/anmelden"],
    [{ kind: "pending" }, "/anmelden"],
    [{ kind: "rejected" }, "/anmelden"],
    [{ kind: "no_access" }, "/anmelden"],
    [{ kind: "admin" }, "/administrator/registrierungsantraege"],
    [{ ...leader, role: "filialleiter" }, "/ablesung"],
  ] as const)("redirects unauthorized direct settings visits", async (access, to) => {
    checkAccountAccessMock.mockResolvedValue(access);
    await expect(SettingsRoute.options.beforeLoad?.({} as never)).rejects.toMatchObject({ options: { to } });
    expect(rpc).not.toHaveBeenCalled();
  });

  it("shows a leader's saved alias, handles a collision, and saves the corrected alias", async () => {
    checkAccountAccessMock.mockResolvedValue(leader);
    await expect(SettingsRoute.options.beforeLoad?.({} as never)).resolves.toEqual({ access: leader });
    rpc.mockImplementation(async (fn, args) => {
      if (fn === "tnc_get_own_login_alias") return { data: { alias: "athos.alt" }, error: null };
      if (args.p_alias === "diot") return { data: null, error: { message: "alias unavailable" } };
      return { data: null, error: null };
    });
    render(<><Toaster /><OwnAliasPanel userId="u1" /></>);
    const input = await screen.findByLabelText("Benutzername");
    expect(input).toHaveValue("athos.alt");
    expect(screen.getByText(/Anmeldung mit Ihrer E-Mail-Adresse ist weiterhin möglich/)).toBeVisible();
    const save = screen.getByRole("button", { name: "Änderung speichern" });
    fireEvent.change(input, { target: { value: "diot" } });
    fireEvent.click(save);
    expect(await screen.findByRole("alert")).toHaveTextContent("bereits vergeben");
    fireEvent.change(input, { target: { value: "athos.chef" } });
    fireEvent.click(save);
    await waitFor(() => expect(screen.getByText("Gespeichert")).toBeVisible());
    expect(input).toHaveValue("athos.chef");
    expect(rpc).toHaveBeenCalledWith("tnc_set_own_login_alias", { p_alias: "athos.chef" });
  });

  it("blocks saving after switching accounts", async () => {
    checkAccountAccessMock.mockResolvedValue({ ...leader, userId: "different" });
    render(<OwnAliasPanel userId="u1" />);
    fireEvent.change(await screen.findByLabelText("Benutzername"), { target: { value: "athos.chef" } });
    fireEvent.click(screen.getByRole("button", { name: "Benutzernamen festlegen" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Zugang hat sich geändert");
    expect(rpc).not.toHaveBeenCalledWith("tnc_set_own_login_alias", expect.anything());
  });

  it("registers with email only and keeps the confirmation modal intact", async () => {
    auth.signUp.mockResolvedValue({ data: { session: null }, error: null });
    renderAnmelden();

    fireEvent.click(await screen.findByRole("tab", { name: "Registrieren" }));
    fireEvent.change(screen.getByLabelText("Name des Unternehmens"), { target: { value: "Nord GmbH" } });
    fireEvent.change(screen.getByLabelText("E-Mail"), { target: { value: "neu@nord.de" } });
    expect(screen.queryByLabelText(/Benutzername/)).toBeNull();
    fireEvent.change(screen.getByLabelText("Passwort"), { target: { value: "SicheresPass1" } });
    fireEvent.submit(screen.getByLabelText("Passwort").closest("form") as HTMLFormElement);

    await screen.findByRole("alertdialog");
    expect(auth.signUp).toHaveBeenCalledWith(
      expect.objectContaining({
        email: "neu@nord.de",
        options: expect.objectContaining({
          data: {
            tnc_registration_company: "Nord GmbH",
          },
        }),
      }),
    );
  });

  it.each([
    { kind: "pending", userId: "u1" },
    { kind: "admin", userId: "u1" },
    leader,
    { ...leader, role: "filialleiter" },
  ])("keeps the signed-in login page free of alias management", async (access) => {
    checkAccountAccessMock.mockResolvedValue(access);
    renderAnmelden();
    await screen.findByRole("button", { name: "Abmelden" });
    expect(screen.queryByLabelText("Benutzername")).toBeNull();
    expect(rpc).not.toHaveBeenCalledWith("tnc_get_own_login_alias");
  });
});
