import { describe, expect, it } from "vitest";
import {
  getPasswordResetRedirectUrl,
  parseRecoveryLinkParams,
  PASSWORD_RESET_REQUEST_NOTICE,
  PRODUCTION_RESET_REDIRECT_URL,
  validateNewPassword,
  validateResetEmail,
} from "@/lib/password-reset";

describe("password reset helpers", () => {
  it("uses https://tnc-insights.de/passwort-neu in production and preserves local/preview origins", () => {
    expect(getPasswordResetRedirectUrl("https://tnc-insights.de")).toBe(PRODUCTION_RESET_REDIRECT_URL);
    expect(getPasswordResetRedirectUrl("https://www.tnc-insights.de")).toBe(PRODUCTION_RESET_REDIRECT_URL);
    expect(getPasswordResetRedirectUrl("http://localhost:8080")).toBe("http://localhost:8080/passwort-neu");
    expect(getPasswordResetRedirectUrl("https://example.github.io", "/Thenumberscheck/")).toBe(
      "https://example.github.io/Thenumberscheck/passwort-neu",
    );
  });

  it("validates email and new password inputs", () => {
    expect(validateResetEmail("ungueltig")).toBeTruthy();
    expect(validateResetEmail("chef@beispiel.de")).toBeUndefined();

    expect(validateNewPassword("kurz", "")).toEqual({
      password: expect.any(String),
      confirmPassword: expect.any(String),
    });
    expect(validateNewPassword("Sicher123!", "Anders123!")).toEqual({
      confirmPassword: expect.any(String),
    });
    expect(validateNewPassword("Sicher123!", "Sicher123!")).toEqual({});
  });

  it("parses Supabase recovery link parameters safely", () => {
    expect(parseRecoveryLinkParams("", "#access_token=abc&refresh_token=def&type=recovery")).toEqual({
      kind: "implicit_recovery",
    });
    expect(parseRecoveryLinkParams("?code=pkce-123", "")).toEqual({
      kind: "pkce_code",
      code: "pkce-123",
    });
    expect(parseRecoveryLinkParams("?token_hash=tok-1&type=recovery", "")).toEqual({
      kind: "token_hash",
      tokenHash: "tok-1",
      otpType: "recovery",
    });
    expect(
      parseRecoveryLinkParams("", "#error=access_denied&error_code=otp_expired&error_description=Email+link+is+invalid"),
    ).toEqual({
      kind: "error",
      code: "otp_expired",
      description: "Email link is invalid",
    });
    expect(parseRecoveryLinkParams("", "")).toEqual({ kind: "none" });
  });

  it("keeps the neutral feedback message identical for known and unknown addresses", () => {
    expect(PASSWORD_RESET_REQUEST_NOTICE).toBe(
      "Wenn zu dieser E-Mail-Adresse ein Konto besteht, erhalten Sie einen Link zum Zurücksetzen Ihres Passworts.",
    );
  });
});