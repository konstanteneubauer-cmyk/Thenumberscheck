import type { ComponentType, ReactNode } from "react";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const auth = vi.hoisted(() => ({ signInWithPassword: vi.fn(), resend: vi.fn(), resetPasswordForEmail: vi.fn(), signUp: vi.fn() }));
vi.mock("@/integrations/supabase/client", () => ({ supabase: { auth } }));
vi.mock("@/lib/account-auth", () => ({ checkAccountAccess: vi.fn().mockResolvedValue({ kind: "anonymous" }), validateRegistration: vi.fn().mockReturnValue({}) }));
vi.mock("@/components/app-shell", () => ({ AppShell: ({ children }: { children: ReactNode }) => children }));
vi.mock("@/components/cloud-workspace", () => ({ AccessStatusCard: () => null }));
vi.mock("@tanstack/react-router", () => ({
  createFileRoute: () => (options: { component: ComponentType }) => ({ options, useSearch: () => ({}) }),
  useNavigate: () => vi.fn(),
  Link: ({ children }: { children: ReactNode }) => children,
}));
import { Route } from "@/routes/anmelden";

async function openLogin() {
  const Component = Route.options.component;
  if (!Component) throw new Error("Login component missing");
  render(<Component />);
  await screen.findByLabelText(/^E-Mail( oder Benutzername)?$/);
  fireEvent.change(screen.getByLabelText(/^E-Mail( oder Benutzername)?$/), { target: { value: "test@example.com" } });
  fireEvent.change(screen.getByLabelText("Passwort"), { target: { value: "Testpassword123" } });
}

afterEach(cleanup);
beforeEach(() => vi.clearAllMocks());

describe("login email actions", () => {
  it("registration without a session never signs in or automatically resends", async () => {
    auth.signUp.mockResolvedValue({ data: { session: null }, error: null });
    await openLogin();
    fireEvent.click(screen.getByRole("tab", { name: "Registrieren" }));
    fireEvent.change(screen.getByLabelText("Name des Unternehmens"), { target: { value: "Testunternehmen" } });
    const form = screen.getByLabelText("Passwort").closest("form");
    if (!form) throw new Error("Registration form missing");
    fireEvent.submit(form);
    const dialog = await screen.findByRole("alertdialog");
    expect(dialog).toHaveTextContent("Bitte bestätigen Sie Ihre E-Mail-Adresse in Ihrem Postfach.");
    fireEvent.click(screen.getByRole("button", { name: "Verstanden" }));
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
    await screen.findByRole("button", { name: "Bestätigungsmail erneut senden" });
    expect(auth.signUp).toHaveBeenCalledTimes(1);
    expect(auth.resend).not.toHaveBeenCalled();
    expect(auth.signInWithPassword).not.toHaveBeenCalled();
  });

  it("does not resend until clicked and blocks duplicate confirmation submissions", async () => {
    auth.signInWithPassword.mockResolvedValue({ error: { code: "email_not_confirmed" } });
    let finish: ((value: { error: null }) => void) | undefined;
    auth.resend.mockImplementation(() => new Promise(resolve => { finish = resolve; }));
    await openLogin();
    fireEvent.submit(screen.getByLabelText("Passwort").closest("form") as HTMLFormElement);
    const resend = await screen.findByRole("button", { name: "Bestätigungsmail erneut senden" });
    expect(auth.resend).not.toHaveBeenCalled();
    fireEvent.click(resend);
    fireEvent.click(resend);
    expect(auth.resend).toHaveBeenCalledTimes(1);
    expect(auth.resend).toHaveBeenCalledWith({ type: "signup", email: "test@example.com", options: { emailRedirectTo: "http://localhost:3000/anmelden" } });
    await act(async () => { finish?.({ error: null }); });
    await waitFor(() => expect(resend).not.toBeDisabled());
    fireEvent.change(screen.getByLabelText(/^E-Mail( oder Benutzername)?$/), { target: { value: "other@example.com" } });
    expect(screen.queryByRole("button", { name: "Bestätigungsmail erneut senden" })).toBeNull();
  });

  it("blocks duplicate reset requests and recovers after a technical failure", async () => {
    let finish: ((value: { error: { status: number } }) => void) | undefined;
    auth.resetPasswordForEmail.mockImplementation(() => new Promise(resolve => { finish = resolve; }));
    await openLogin();
    fireEvent.click(screen.getByRole("button", { name: "Passwort vergessen?" }));
    const form = screen.getByLabelText(/^E-Mail( oder Benutzername)?$/).closest("form");
    if (!form) throw new Error("Reset form missing");
    fireEvent.submit(form);
    fireEvent.submit(form);
    expect(auth.resetPasswordForEmail).toHaveBeenCalledTimes(1);
    await act(async () => { finish?.({ error: { status: 500 } }); });
    expect(await screen.findByRole("alert")).toBeVisible();
    expect(screen.queryByRole("status")).toBeNull();
    auth.resetPasswordForEmail.mockResolvedValue({ error: null });
    fireEvent.submit(form);
    await screen.findByRole("status");
    expect(screen.queryByRole("alert")).toBeNull();
    expect(auth.resetPasswordForEmail).toHaveBeenCalledTimes(2);
  });

  it("does not offer confirmation resend for invalid credentials", async () => {
    auth.signInWithPassword.mockResolvedValue({ error: { code: "invalid_credentials" } });
    await openLogin();
    const form = screen.getByLabelText("Passwort").closest("form");
    if (!form) throw new Error("Login form missing");
    fireEvent.submit(form);
    await screen.findByRole("alert");
    expect(screen.queryByRole("button", { name: "Bestätigungsmail erneut senden" })).toBeNull();
    expect(auth.resend).not.toHaveBeenCalled();
  });
});