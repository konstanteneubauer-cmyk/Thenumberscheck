import { beforeEach, describe, expect, it, vi } from "vitest";

const getSession = vi.hoisted(() => vi.fn());
const rpc = vi.hoisted(() => vi.fn());
vi.mock("@/integrations/supabase/client", () => ({ supabase: { auth: { getSession }, rpc } }));

import {
  createReaderAccess,
  readerStatus,
  resetReaderPassword,
  renameTeamReader,
  revokeReaderAccess,
  teamWorkspaceSchema,
  validateNewReader,
  suggestReaderAlias,
} from "@/lib/team-access";

const branchId = "11111111-1111-4111-8111-111111111111";
const userId = "22222222-2222-4222-8222-222222222222";

beforeEach(() => {
  vi.clearAllMocks();
  getSession.mockResolvedValue({ data: { session: { access_token: "leader-token" } } });
  rpc.mockResolvedValue({ data: null, error: null });
});

describe("team access", () => {
  it("requires an own branch and a valid globally normalized alias", () => {
    expect(validateNewReader("", "ab")).toEqual({
      branch: expect.any(String),
      alias: expect.any(String),
    });
    expect(validateNewReader(branchId, "Anna.Innenstadt")).toEqual({});
  });

  it("checks a six-digit alternative before returning it for a taken alias", async () => {
    rpc.mockResolvedValueOnce({ error: { message: "alias unavailable" } });
    const name = await suggestReaderAlias(branchId, "Lena.Mueller.Athos.Berlin");
    expect(name).toMatch(/^Lena\.Mueller\.Athos\.Berlin\.[0-9]{6}$/);
    expect(rpc).toHaveBeenLastCalledWith("tnc_team_prepare_create", {
      p_branch_id: branchId,
      p_alias: name,
    });
  });

  it("distinguishes active, password-required and revoked readers", () => {
    expect(readerStatus({ active: true, must_change_password: false })).toBe("Aktiv");
    expect(readerStatus({ active: true, must_change_password: true })).toBe("Startkennwort offen");
    expect(readerStatus({ active: false, must_change_password: true })).toBe("Zugriff entzogen");
  });

  it("renames the selected identity using the last saved display name and reports a stale edit", async () => {
    const companyId = "33333333-3333-4333-8333-333333333333";
    const reader = {
      user_id: userId,
      branch_id: branchId,
      branch_name: "West",
      active: true,
      alias: "Mara.Weiss.Firma.Stadt",
      display_name: "Mara Weiß",
      created_at: null,
      revoked_at: null,
      must_change_password: false,
    };
    await renameTeamReader(companyId, reader, " Lina Weiß ");
    expect(rpc).toHaveBeenLastCalledWith("tnc_rename_team_reader", {
      p_company_id: companyId,
      p_user_id: userId,
      p_expected_name: "Mara Weiß",
      p_name: "Lina Weiß",
    });
    rpc.mockResolvedValueOnce({ error: { code: "40001", message: "Konflikt" } });
    await expect(renameTeamReader(companyId, reader, "Lina Weiß")).rejects.toThrow(
      "inzwischen geändert",
    );
    await expect(renameTeamReader(companyId, reader, "  ")).rejects.toThrow("1 bis 120");
    expect(rpc).toHaveBeenCalledTimes(2);
  });

  it("accepts only complete tenant-scoped team data", () => {
    expect(teamWorkspaceSchema.safeParse({ company: {}, branches: [], readers: [] }).success).toBe(
      false,
    );
    expect(
      teamWorkspaceSchema.safeParse({
        company: { id: "33333333-3333-4333-8333-333333333333", name: "Athos" },
        branches: [{ id: branchId, name: "Nord", city: null }],
        readers: [],
      }).success,
    ).toBe(true);
  });

  it("normalizes missing postal codes and preserves leading zeros in existing ones", () => {
    const branch = { id: branchId, name: "Nord", city: "Thale" };
    const result = teamWorkspaceSchema.parse({
      company: { id: "33333333-3333-4333-8333-333333333333", name: "Athos" },
      branches: [
        branch,
        { ...branch, id: "44444444-4444-4444-8444-444444444444", postal_code: "06502" },
      ],
      readers: [],
    });
    expect(result.branches.map((value) => value.postal_code)).toEqual([null, "06502"]);
  });

  it("creates with the leader bearer and never sends a password in the request", async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        ok: true,
        userId,
        alias: "Anna.Nord",
        startPassword: "OnlyOnce!234567890abcd",
      }),
    });
    vi.stubGlobal("fetch", fetchMock);

    const result = await createReaderAccess(branchId, "Anna.Nord");
    expect(result.startPassword).toBe("OnlyOnce!234567890abcd");
    const [, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(init.headers).toEqual({
      "Content-Type": "application/json",
      Authorization: "Bearer leader-token",
    });
    expect(JSON.parse(String(init.body))).toEqual({
      action: "create",
      branchId,
      alias: "Anna.Nord",
    });
    expect(String(init.body)).not.toContain("startPassword");
  });

  it("resets only the selected reader and returns the new start password once", async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ ok: true, userId, startPassword: "Reset!234567890abcdef" }),
    });
    vi.stubGlobal("fetch", fetchMock);
    await resetReaderPassword(userId);
    const [, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(JSON.parse(String(init.body))).toEqual({ action: "reset", userId });
  });

  it("revokes through the tenant-checking RPC without deleting readings", async () => {
    await revokeReaderAccess(userId);
    expect(rpc).toHaveBeenCalledWith("tnc_team_revoke_reader", { p_user_id: userId });
    expect(rpc).not.toHaveBeenCalledWith("deleteUser", expect.anything());
  });

  it("surfaces a collision without creating a second request", async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: false,
      json: async () => ({ error: "Dieser Benutzername ist bereits vergeben." }),
    });
    vi.stubGlobal("fetch", fetchMock);
    await expect(createReaderAccess(branchId, "DIOT")).rejects.toThrow("bereits vergeben");
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});
