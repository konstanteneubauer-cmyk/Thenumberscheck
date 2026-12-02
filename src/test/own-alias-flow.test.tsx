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
vi.mock("@tanstack/react-router", () => ({
  createFileRoute: () => (options: { component: ComponentType }) => ({ options, useSearch: () => ({}) }),
  useNavigate: () => navigateMock,
  Link: ({ children }: { children: ReactNode }) => children,
}));

import { Route } from "@/routes/anmelden";
import { setOwnLoginAlias, validateAliasSetup } from "@/lib/admin-auth";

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
  it("validates alias setup inputs and maps server collision errors cleanly", async () => {
    expect(validateAliasSetup("not-an-email", "", "ab")).toEqual({
      email: expect.any(String),
      password: expect.any(String),
      alias: expect.any(String),
    });
    expect(validateAliasSetup("chef@firma.de", "geheim123", "Chef.01")).toEqual({});

    const collisionClient = {
      auth: { getUser: vi.fn() },
      rpc: vi.fn().mockResolvedValue({ data: null, error: { message: "alias unavailable" } }),
    };
    const res = await setOwnLoginAlias("DIOT", collisionClient);
    expect(res.alias).toBeNull();
    expect(res.error).toContain("bereits vergeben");
  });

  it("authenticates first on 'Benutzernamen festlegen' and blocks alias save when login fails", async () => {
    auth.signInWithPassword.mockResolvedValue({ error: { code: "invalid_credentials" } });
    renderAnmelden();

    fireEvent.click(await screen.findByRole("button", { name: "Benutzernamen festlegen" }));
    fireEvent.change(screen.getByLabelText("E-Mail"), { target: { value: "admin@tnc.de" } });
    fireEvent.change(screen.getByLabelText("Passwort"), { target: { value: "falsch" } });
    fireEvent.change(screen.getByLabelText("Benutzername"), { target: { value: "HauptAdmin" } });
    fireEvent.submit(screen.getByLabelText("Benutzername").closest("form") as HTMLFormElement);

    expect(await screen.findByRole("alert")).toHaveTextContent("Anmeldung fehlgeschlagen");
    expect(auth.signInWithPassword).toHaveBeenCalledWith({ email: "admin@tnc.de", password: "falsch" });
    expect(rpc).not.toHaveBeenCalledWith("tnc_set_own_login_alias", expect.anything());
  });

  it.each([
    {
      label: "admin",
      access: { kind: "admin" as const, userId: "u-admin" },
      expectedTo: "/administrator/registrierungsantraege",
    },
    {
      label: "leitung",
      access: { kind: "company_member" as const, userId: "u-leitung", companyId: "c1", companyName: "Athos", role: "leitung" as const },
      expectedTo: "/dashboard",
    },
    {
      label: "filialleiter",
      access: { kind: "company_member" as const, userId: "u-filiale", companyId: "c1", companyName: "Athos", role: "filialleiter" as const },
      expectedTo: "/ablesung",
    },
  ])("saves own alias after auth and routes $label to $expectedTo", async ({ access, expectedTo }) => {
    auth.signInWithPassword.mockResolvedValue({ error: null });
    checkAccountAccessMock
      .mockResolvedValueOnce({ kind: "anonymous" })
      .mockResolvedValueOnce(access);
    rpc.mockImplementation(async (fn: string) => {
      if (fn === "tnc_set_own_login_alias") return { data: null, error: null };
      return { data: { alias: "MeinName", requested_alias: null }, error: null };
    });

    renderAnmelden();
    fireEvent.click(await screen.findByRole("button", { name: "Benutzernamen festlegen" }));
    fireEvent.change(screen.getByLabelText("E-Mail"), { target: { value: "user@tnc.de" } });
    fireEvent.change(screen.getByLabelText("Passwort"), { target: { value: "Richtig123" } });
    fireEvent.change(screen.getByLabelText("Benutzername"), { target: { value: "MeinName" } });
    fireEvent.submit(screen.getByLabelText("Benutzername").closest("form") as HTMLFormElement);

    await waitFor(() => {
      expect(rpc).toHaveBeenCalledWith("tnc_set_own_login_alias", { p_alias: "MeinName" });
      expect(navigateMock).toHaveBeenCalledWith({ to: expectedTo });
    });
  });

  it("keeps signed-in session on alias collision so user can pick another alias immediately", async () => {
    auth.signInWithPassword.mockResolvedValue({ error: null });
    checkAccountAccessMock
      .mockResolvedValueOnce({ kind: "anonymous" })
      .mockResolvedValueOnce({
        kind: "company_member",
        userId: "u-leitung",
        companyId: "c1",
        companyName: "Athos",
        role: "leitung",
      });
    rpc.mockImplementation(async (fn: string, args?: { p_alias?: string }) => {
      if (fn === "tnc_set_own_login_alias" && args?.p_alias === "diot") {
        return { data: null, error: { message: "alias unavailable" } };
      }
      if (fn === "tnc_set_own_login_alias") {
        return { data: null, error: null };
      }
      return { data: { alias: null, requested_alias: null }, error: null };
    });

    renderAnmelden();
    fireEvent.click(await screen.findByRole("button", { name: "Benutzernamen festlegen" }));
    fireEvent.change(screen.getByLabelText("E-Mail"), { target: { value: "chef@athos.de" } });
    fireEvent.change(screen.getByLabelText("Passwort"), { target: { value: "Richtig123" } });
    fireEvent.change(screen.getByLabelText("Benutzername"), { target: { value: "diot" } });
    fireEvent.submit(screen.getByLabelText("Benutzername").closest("form") as HTMLFormElement);

    expect(await screen.findByText(/bereits vergeben/i)).toBeVisible();
    expect(navigateMock).not.toHaveBeenCalled();

    fireEvent.change(screen.getByLabelText("Eigener Benutzername"), { target: { value: "athos.chef" } });
    fireEvent.submit(screen.getByLabelText("Eigener Benutzername").closest("form") as HTMLFormElement);

    expect(await screen.findByText(/Benutzername „athos\.chef“ wurde gespeichert\./)).toBeVisible();
    expect(rpc).toHaveBeenCalledWith("tnc_set_own_login_alias", { p_alias: "athos.chef" });
  });

  it("sends optional registration alias in signUp metadata and keeps confirmation modal intact", async () => {
    auth.signUp.mockResolvedValue({ data: { session: null }, error: null });
    renderAnmelden();

    fireEvent.click(await screen.findByRole("tab", { name: "Registrieren" }));
    fireEvent.change(screen.getByLabelText("Name des Unternehmens"), { target: { value: "Nord GmbH" } });
    fireEvent.change(screen.getByLabelText("E-Mail"), { target: { value: "neu@nord.de" } });
    fireEvent.change(screen.getByLabelText("Benutzername (optional)"), { target: { value: "nord.leitung" } });
    fireEvent.change(screen.getByLabelText("Passwort"), { target: { value: "SicheresPass1" } });
    fireEvent.submit(screen.getByLabelText("Passwort").closest("form") as HTMLFormElement);

    await screen.findByRole("alertdialog");
    expect(auth.signUp).toHaveBeenCalledWith(
      expect.objectContaining({
        email: "neu@nord.de",
        options: expect.objectContaining({
          data: {
            tnc_registration_company: "Nord GmbH",
            tnc_registration_alias: "nord.leitung",
          },
        }),
      }),
    );
  });

  it("shows registration collision notice for signed-in pending account and resets state on sign-out/session switch", async () => {
    checkAccountAccessMock.mockResolvedValue({
      kind: "pending",
      userId: "u-pending-1",
      companyName: "Nord GmbH",
      createdAt: "2026-12-01T10:00:00Z",
    });
    rpc.mockResolvedValue({ data: { alias: null, requested_alias: "DIOT" }, error: null });

    renderAnmelden();
    expect(
      await screen.findByText(/Ihr bei der Registrierung gewünschter Benutzername „DIOT“ ist bereits vergeben/i),
    ).toBeVisible();

    fireEvent.click(screen.getByRole("button", { name: "Abmelden" }));
    await screen.findByRole("tab", { name: "Anmelden" });
    expect(screen.queryByText(/DIOT/)).toBeNull();
  });
});