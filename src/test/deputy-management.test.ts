import { describe, expect, it, vi } from "vitest";
import {
  deleteOwnerDeputyAccount,
  fetchOwnerDeputies,
  revokeOwnerDeputy,
  updateOwnerDeputyAlias,
  validateLoginAlias,
} from "@/lib/admin-auth";
import {
  extractImplicitSessionTokens,
  isInviteLinkParams,
  parseRecoveryLinkParams,
} from "@/lib/password-reset";

function mockRpcClient(data: unknown, error: unknown = null) {
  return {
    auth: {
      getUser: vi.fn(async () => ({ data: { user: { id: "owner-1" } } })),
      getSession: vi.fn(async () => ({ data: { session: { access_token: "tok.a.b" } } })),
    },
    rpc: vi.fn(async () => ({ data, error })),
  };
}

describe("owner deputy management", () => {
  it("lists pending, active, and revoked deputies for the owner and blocks unauthorized callers", async () => {
    const rows = [
      {
        user_id: "dep-1",
        alias: "DIOT",
        email: "ls-halle@gmx.de",
        status: "pending",
        created_at: "2026-12-01T21:19:03Z",
        activated_at: null,
      },
      {
        user_id: "dep-2",
        alias: "VIZE2",
        email: "vize@example.de",
        status: "active",
        created_at: "2026-12-01T10:00:00Z",
        activated_at: "2026-12-01T11:00:00Z",
      },
    ];
    const okClient = mockRpcClient(rows);
    expect(await fetchOwnerDeputies(okClient)).toEqual(rows);
    expect(okClient.rpc).toHaveBeenCalledWith("tnc_owner_list_deputies");

    const forbiddenClient = mockRpcClient(null, { message: "forbidden" });
    await expect(fetchOwnerDeputies(forbiddenClient)).rejects.toThrow("konnte nicht geladen werden");
  });

  it("revokes pending or active deputies and protects the owner", async () => {
    const okClient = mockRpcClient(null);
    await expect(revokeOwnerDeputy("dep-1", okClient)).resolves.toBeUndefined();
    expect(okClient.rpc).toHaveBeenCalledWith("tnc_owner_revoke_deputy", { p_user_id: "dep-1" });

    const ownerProtected = mockRpcClient(null, { message: "owner is protected" });
    await expect(revokeOwnerDeputy("owner-1", ownerProtected)).rejects.toThrow("Hauptadministrator ist geschützt");
  });

  it("validates alias format and maps duplicate/protected errors", async () => {
    expect(validateLoginAlias("DI")).toBeTruthy();
    expect(validateLoginAlias("DI OT")).toBeTruthy();
    expect(validateLoginAlias("DIOT_2")).toBeNull();

    const client = mockRpcClient(null);
    await expect(updateOwnerDeputyAlias("dep-1", "a b", client)).rejects.toThrow("3 bis 30 Zeichen");
    expect(client.rpc).not.toHaveBeenCalled();

    await expect(updateOwnerDeputyAlias("dep-1", " DIOT_NEW ", client)).resolves.toBeUndefined();
    expect(client.rpc).toHaveBeenCalledWith("tnc_owner_update_deputy_alias", {
      p_user_id: "dep-1",
      p_alias: "DIOT_NEW",
    });

    const taken = mockRpcClient(null, { message: "alias unavailable" });
    await expect(updateOwnerDeputyAlias("dep-1", "DIOT", taken)).rejects.toThrow("bereits vergeben");

    const ownerProtected = mockRpcClient(null, { message: "owner is protected" });
    await expect(updateOwnerDeputyAlias("owner-1", "NEU1", ownerProtected)).rejects.toThrow(
      "Hauptadministrator ist geschützt",
    );
  });

  it("calls the server endpoint for deputy account deletion with bearer auth and rejects missing session", async () => {
    const client = mockRpcClient(null);
    const okFetch = vi.fn(async () => new Response(JSON.stringify({ ok: true }), { status: 200 })) as unknown as typeof fetch;

    await expect(deleteOwnerDeputyAccount("dep-1", client, okFetch)).resolves.toBeUndefined();
    expect(okFetch).toHaveBeenCalledWith("/api/owner-delete-deputy", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: "Bearer tok.a.b",
      },
      body: JSON.stringify({ userId: "dep-1" }),
    });

    const forbiddenFetch = vi.fn(
      async () => new Response(JSON.stringify({ error: "Der Hauptadministrator ist geschützt und kann nicht entfernt werden." }), { status: 403 }),
    ) as unknown as typeof fetch;
    await expect(deleteOwnerDeputyAccount("owner-1", client, forbiddenFetch)).rejects.toThrow(
      "Hauptadministrator ist geschützt",
    );

    const signedOutClient = {
      auth: {
        getUser: vi.fn(async () => ({ data: { user: null } })),
        getSession: vi.fn(async () => ({ data: { session: null } })),
      },
      rpc: vi.fn(),
    };
    await expect(deleteOwnerDeputyAccount("dep-1", signedOutClient, okFetch)).rejects.toThrow("Anmeldung erforderlich");
  });

  it("extracts invite session tokens and detects invite links for /passwort-neu", () => {
    const hash = "#access_token=acc-123&refresh_token=ref-456&type=invite";
    expect(parseRecoveryLinkParams("", hash)).toEqual({ kind: "implicit_recovery" });
    expect(isInviteLinkParams("", hash)).toBe(true);
    expect(extractImplicitSessionTokens(hash)).toEqual({
      accessToken: "acc-123",
      refreshToken: "ref-456",
    });

    expect(isInviteLinkParams("?token_hash=abc&type=invite", "")).toBe(true);
    expect(isInviteLinkParams("", "#access_token=a&type=recovery")).toBe(false);
    expect(extractImplicitSessionTokens("#type=invite")).toBeNull();
  });
});