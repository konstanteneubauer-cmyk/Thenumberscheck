import { describe, expect, it } from "vitest";
import { checkAdminAccess, validateLogin } from "@/lib/admin-auth";

const client = (user: unknown, rpc: { data: unknown; error: unknown }) => ({
  auth: { getUser: async () => ({ data: { user } }) },
  rpc: async () => rpc,
});

describe("admin access", () => {
  it("not signed in", async () => expect(await checkAdminAccess(client(null, { data: true, error: null }))).toEqual({ signedIn: false }));
  it("admin only when rpc returns true", async () => expect(await checkAdminAccess(client({ id: "u" }, { data: true, error: null }))).toEqual({ signedIn: true, isAdmin: true }));
  it("rpc false means no admin", async () => expect(await checkAdminAccess(client({ id: "u" }, { data: false, error: null }))).toEqual({ signedIn: true, isAdmin: false }));
  it("rpc error means no admin", async () => expect(await checkAdminAccess(client({ id: "u" }, { data: true, error: { message: "x" } }))).toEqual({ signedIn: true, isAdmin: false }));
  it("validates login input", () => {
    expect(validateLogin("bad", "")).toEqual({ email: expect.any(String), password: expect.any(String) });
    expect(validateLogin("a@b.de", "x")).toEqual({});
  });
});
