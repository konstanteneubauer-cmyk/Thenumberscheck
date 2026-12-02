import type { ComponentType, ReactNode } from "react";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const auth = vi.hoisted(() => ({
  signInWithPassword: vi.fn(),
  resend: vi.fn(),
  resetPasswordForEmail: vi.fn(),
  signUp: vi.fn(),
}));
vi.mock("@/integrations/supabase/client", () => ({ supabase: { auth } }));
vi.mock("@/lib/account-auth", () => ({
  checkAccountAccess: vi.fn().mockResolvedValue({ kind: "anonymous" }),
  validateRegistration: vi.fn().mockReturnValue({}),
}));
vi.mock("@/components/app-shell", () => ({ AppShell: ({ children }: { children: ReactNode }) => children }));
vi.mock("@/components/cloud-workspace", () => ({ AccessStatusCard: () => null }));
vi.mock("@tanstack/react-router", () => ({
  createFileRoute: () => (options: { component: ComponentType }) => ({ options, useSearch: () => ({}) }),
  useNavigate: () => vi.fn(),
  Link: ({ children }: { children: ReactNode }) => children,
}));
import { Route } from "@/routes/anmelden";

const HEADING = "Bitte bestätigen Sie Ihre E-Mail-Adresse in Ihrem Postfach.";
const SPAM_NOTE = "Noch nicht angekommen? Bitte im Spam-Ordner nachsehen.";

function LoginPageView() {
  const Component = Route.options.component;
  if (!Component) throw new Error("Login component missing");
  return <Component />;
}

async function openLoginTab() {
  render(LoginPageView());
  await screen.findByLabelText(/^E-Mail( oder Benutzername)?$/);
}

async function submitRegistration() {
  fireEvent.click(screen.getByRole("tab", { name: "Registrieren" }));
  fireEvent.change(screen.getByLabelText("Name des Unternehmens"), { target: { value: "Testunternehmen" } });
  fireEvent.change(screen.getByLabelText(/^E-Mail( oder Benutzername)?$/), { target: { value: "test@example.com" } });
  fireEvent.change(screen.getByLabelText("Passwort"), { target: { value: "Testpassword123" } });
  const form = screen.getByLabelText("Passwort").closest("form");
  if (!form) throw new Error("Registration form missing");
  fireEvent.submit(form);
}

afterEach(cleanup);
beforeEach(() => vi.clearAllMocks());

describe("registration confirmation modal", () => {
  it("opens after a successful registration whose e-mail still needs confirmation", async () => {
    auth.signUp.mockResolvedValue({ data: { session: null }, error: null });
    await openLoginTab();
    await submitRegistration();

    const dialog = await screen.findByRole("alertdialog");
    expect(dialog).toHaveTextContent(HEADING);
    expect(dialog).toHaveTextContent(SPAM_NOTE);
    expect(screen.getByRole("button", { name: "Verstanden" })).toBeVisible();
    expect(auth.signUp).toHaveBeenCalledTimes(1);
    expect(auth.resend).not.toHaveBeenCalled();
    expect(auth.signInWithPassword).not.toHaveBeenCalled();
  });

  it("closes on the Verstanden button and keeps the resend action available afterwards", async () => {
    auth.signUp.mockResolvedValue({ data: { session: null }, error: null });
    await openLoginTab();
    await submitRegistration();

    await screen.findByRole("alertdialog");
    fireEvent.click(screen.getByRole("button", { name: "Verstanden" }));
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());

    const resend = screen.getByRole("button", { name: "Bestätigungsmail erneut senden" });
    expect(resend).toBeVisible();
    expect(auth.resend).not.toHaveBeenCalled();
    fireEvent.click(resend);
    expect(auth.resend).toHaveBeenCalledWith({
      type: "signup",
      email: "test@example.com",
      options: { emailRedirectTo: "http://localhost:3000/anmelden" },
    });
  });

  it("does not open on a fresh page load without any submission", async () => {
    auth.signUp.mockResolvedValue({ data: { session: null }, error: null });
    await openLoginTab();
    expect(screen.queryByRole("alertdialog")).toBeNull();
    expect(auth.signUp).not.toHaveBeenCalled();
  });

  it("does not open for a login, a failed registration or a password-reset request", async () => {
    auth.signInWithPassword.mockResolvedValue({ error: { code: "email_not_confirmed" } });
    await openLoginTab();
    fireEvent.change(screen.getByLabelText(/^E-Mail( oder Benutzername)?$/), { target: { value: "test@example.com" } });
    fireEvent.change(screen.getByLabelText("Passwort"), { target: { value: "Testpassword123" } });
    fireEvent.submit(screen.getByLabelText("Passwort").closest("form") as HTMLFormElement);
    await screen.findByRole("button", { name: "Bestätigungsmail erneut senden" });
    expect(screen.queryByRole("alertdialog")).toBeNull();

    auth.signUp.mockResolvedValue({ data: null, error: { message: "duplicate" } });
    fireEvent.click(screen.getByRole("tab", { name: "Registrieren" }));
    fireEvent.change(screen.getByLabelText("Name des Unternehmens"), { target: { value: "Testunternehmen" } });
    fireEvent.submit(screen.getByLabelText("Passwort").closest("form") as HTMLFormElement);
    await screen.findByRole("alert");
    expect(screen.queryByRole("alertdialog")).toBeNull();

    auth.resetPasswordForEmail.mockResolvedValue({ error: null });
    fireEvent.click(screen.getByRole("tab", { name: "Anmelden" }));
    fireEvent.click(screen.getByRole("button", { name: "Passwort vergessen?" }));
    fireEvent.change(screen.getByLabelText(/^E-Mail( oder Benutzername)?$/), { target: { value: "test@example.com" } });
    fireEvent.submit(screen.getByLabelText(/^E-Mail( oder Benutzername)?$/).closest("form") as HTMLFormElement);
    await screen.findByRole("status");
    expect(screen.queryByRole("alertdialog")).toBeNull();
  });
});
