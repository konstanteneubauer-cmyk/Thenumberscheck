import { describe, expect, it, vi } from "vitest";
import { resolveLoginEmail, validateLogin } from "@/lib/admin-auth";
import { parseRecoveryLinkParams } from "@/lib/password-reset";

const client = (data: unknown, error: unknown = null) => ({ auth: { getUser: vi.fn() }, rpc: vi.fn(async () => ({ data, error })) });

describe("login alias", () => {
  it("accepts e-mail or alias, rejects garbage", () => {
    expect(validateLogin("a@b.de", "x").email).toBeUndefined();
    expect(validateLogin("DIOT", "x").email).toBeUndefined();
    expect(validateLogin("a b", "x").email).toBeDefined();
  });
  it("e-mail is used directly without RPC", async () => {
    const c = client(null);
    expect(await resolveLoginEmail(" a@b.de ", "pw", c)).toBe("a@b.de");
    expect(c.rpc).not.toHaveBeenCalled();
  });
  it("alias resolves only through password-checked RPC", async () => {
    const c = client("ls@x.de");
    expect(await resolveLoginEmail("diot", "pw", c)).toBe("ls@x.de");
    expect(c.rpc).toHaveBeenCalledWith("tnc_resolve_login_alias", { p_alias: "diot", p_password: "pw" });
    expect(await resolveLoginEmail("diot", "bad", client(null))).toBeNull();
    expect(await resolveLoginEmail("diot", "pw", client("x", { message: "e" }))).toBeNull();
  });
  it("invite links are accepted on the set-password page", () => {
    expect(parseRecoveryLinkParams("?token_hash=t&type=invite", "")).toEqual({ kind: "token_hash", tokenHash: "t", otpType: "invite" });
    expect(parseRecoveryLinkParams("", "#access_token=a&type=invite").kind).toBe("implicit_recovery");
  });
});
