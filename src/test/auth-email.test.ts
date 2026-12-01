import { describe, expect, it, vi } from "vitest";
import { getAuthEmailError, getConfirmationRedirectUrl, needsEmailConfirmation, requestAuthEmail } from "@/lib/auth-email";

describe("authentication email requests", () => {
  it("only offers confirmation for email_not_confirmed", () => {
    expect(needsEmailConfirmation({ code: "email_not_confirmed" })).toBe(true);
    expect(needsEmailConfirmation({ code: "invalid_credentials" })).toBe(false);
    expect(needsEmailConfirmation(null)).toBe(false);
  });

  it("resends signup confirmation once with the entered address and existing login redirect", async () => {
    const auth = { resend: vi.fn().mockResolvedValue({ error: null }), resetPasswordForEmail: vi.fn() };
    expect(getConfirmationRedirectUrl("https://tnc-insights.de")).toBe("https://tnc-insights.de/anmelden");
    await requestAuthEmail(auth, "signup", " test@example.com ", getConfirmationRedirectUrl("https://tnc-insights.de"));
    expect(auth.resend).toHaveBeenCalledExactlyOnceWith({ type: "signup", email: "test@example.com", options: { emailRedirectTo: "https://tnc-insights.de/anmelden" } });
    expect(auth.resetPasswordForEmail).not.toHaveBeenCalled();
  });

  it("does not swallow technical reset errors or retry them", async () => {
    const auth = { resend: vi.fn(), resetPasswordForEmail: vi.fn().mockResolvedValue({ error: { code: "unexpected_failure", status: 500 } }) };
    expect(await requestAuthEmail(auth, "recovery", "test@example.com", "https://tnc-insights.de/passwort-neu")).not.toBeNull();
    expect(auth.resetPasswordForEmail).toHaveBeenCalledExactlyOnceWith("test@example.com", { redirectTo: "https://tnc-insights.de/passwort-neu" });
    expect(auth.resend).not.toHaveBeenCalled();
  });

  it("reports network failures without retrying", async () => {
    const auth = { resend: vi.fn().mockRejectedValue(new Error("network")), resetPasswordForEmail: vi.fn() };
    expect(await requestAuthEmail(auth, "signup", "test@example.com", "https://tnc-insights.de/anmelden")).not.toBeNull();
    expect(auth.resend).toHaveBeenCalledTimes(1);
  });

  it("handles rate limits for both confirmation and reset", async () => {
    const auth = { resend: vi.fn().mockResolvedValue({ error: { code: "over_email_send_rate_limit", status: 429 } }), resetPasswordForEmail: vi.fn().mockResolvedValue({ error: { status: 429 } }) };
    expect(await requestAuthEmail(auth, "signup", "test@example.com", "https://tnc-insights.de/anmelden")).not.toBeNull();
    expect(await requestAuthEmail(auth, "recovery", "test@example.com", "https://tnc-insights.de/passwort-neu")).not.toBeNull();
  });

  it("keeps account existence neutral for email requests", () => {
    expect(getAuthEmailError(null)).toBeNull();
    expect(getAuthEmailError({ code: "user_not_found" })).toBeNull();
    expect(getAuthEmailError({ code: "email_already_confirmed" })).toBeNull();
  });
});