import { describe, expect, it } from "vitest";
import {
  checkAdminAccess,
  decideRegistrationRequest,
  fetchAdminPendingRequestCount,
  fetchAdminRegistrationRequests,
  formatDateShortDe,
  validateLogin,
} from "@/lib/admin-auth";

const client = (user: unknown, rpc: { data: unknown; error: unknown }, onRpc?: (fn: string, args?: Record<string, unknown>) => void) => ({
  auth: { getUser: async () => ({ data: { user } }) },
  rpc: async (fn: string, args?: Record<string, unknown>) => {
    onRpc?.(fn, args);
    return rpc;
  },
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

describe("admin registration requests helpers", () => {
  it("returns empty list and error when server RPC denies access", async () => {
    const res = await fetchAdminRegistrationRequests(client({ id: "u" }, { data: null, error: { message: "Keine Berechtigung" } }));
    expect(res.data).toEqual([]);
    expect(res.error).toBeTruthy();
  });

  it("returns null pending count when server RPC denies access", async () => {
    expect(await fetchAdminPendingRequestCount(client({ id: "u" }, { data: null, error: { message: "Keine Berechtigung" } }))).toBeNull();
    expect(await fetchAdminPendingRequestCount(client({ id: "a" }, { data: 2, error: null }))).toBe(2);
  });

  it("routes approve and reject decisions to dedicated server RPCs", async () => {
    const calls: Array<{ fn: string; args?: Record<string, unknown> | undefined }> = [];
    const c = client({ id: "a" }, { data: null, error: null }, (fn, args) => calls.push({ fn, args }));
    expect(await decideRegistrationRequest("req-1", "approve", c)).toEqual({ error: null });
    expect(await decideRegistrationRequest("req-2", "reject", c)).toEqual({ error: null });
    expect(calls).toEqual([
      { fn: "tnc_approve_registration_request", args: { p_request_id: "req-1" } },
      { fn: "tnc_reject_registration_request", args: { p_request_id: "req-2" } },
    ]);
  });

  it("formats dates as DD.MM.YYYY in German locale", () => {
    expect(formatDateShortDe("2026-12-01T10:00:00Z")).toBe("01.12.2026");
    expect(formatDateShortDe(null)).toBe("–");
  });
});
