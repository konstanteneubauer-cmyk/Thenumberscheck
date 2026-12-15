import { describe, expect, it } from "vitest";
import {
  checkAccountAccess,
  validateBranchInput,
  validateRegistration,
  type AccountAuthClient,
} from "@/lib/account-auth";

function mockClient(opts: {
  user?: { id: string; user_metadata?: Record<string, unknown> } | null;
  isAdmin?: boolean;
  adminError?: unknown;
  membership?: { company_id: string; role: string } | null;
  company?: { id: string; name: string } | null;
  request?: {
    company_name: string;
    status: string;
    created_at?: string;
    reviewed_at?: string | null;
  } | null;
}): AccountAuthClient {
  return {
    auth: {
      getUser: async () => ({ data: { user: opts.user ?? null } }),
    },
    rpc: async () => ({ data: opts.isAdmin ?? false, error: opts.adminError ?? null }),
    from: (table: string) => ({
      select: () => ({
        eq: () => ({
          maybeSingle: async () => {
            if (table === "company_members") return { data: opts.membership ?? null, error: null };
            if (table === "registration_requests")
              return { data: opts.request ?? null, error: null };
            return { data: null, error: null };
          },
          single: async () => {
            if (table === "companies")
              return {
                data: opts.company ?? null,
                error: opts.company ? null : { message: "not found" },
              };
            return { data: null, error: { message: "not found" } };
          },
        }),
      }),
    }),
  };
}

describe("account access resolution", () => {
  it("returns anonymous when not signed in", async () => {
    expect(await checkAccountAccess(mockClient({ user: null }))).toEqual({ kind: "anonymous" });
  });

  it("grants admin only via server RPC", async () => {
    expect(await checkAccountAccess(mockClient({ user: { id: "a1" }, isAdmin: true }))).toEqual({
      kind: "admin",
      userId: "a1",
    });
  });

  it("ignores user_metadata claims and blocks unapproved accounts", async () => {
    const res = await checkAccountAccess(
      mockClient({
        user: {
          id: "u1",
          user_metadata: { role: "admin", approved: true, tnc_signup_company: "Fake GmbH" },
        },
        isAdmin: false,
        membership: null,
        request: {
          company_name: "Test GmbH",
          status: "pending",
          created_at: "2026-12-01T10:00:00Z",
        },
      }),
    );
    expect(res).toEqual({
      kind: "pending",
      userId: "u1",
      companyName: "Test GmbH",
      createdAt: "2026-12-01T10:00:00Z",
    });
  });

  it("returns rejected status for rejected requests", async () => {
    const res = await checkAccountAccess(
      mockClient({
        user: { id: "u2" },
        request: {
          company_name: "Abgelehnt AG",
          status: "rejected",
          reviewed_at: "2026-12-01T12:00:00Z",
        },
      }),
    );
    expect(res).toEqual({
      kind: "rejected",
      userId: "u2",
      companyName: "Abgelehnt AG",
      reviewedAt: "2026-12-01T12:00:00Z",
    });
  });

  it("returns company_member for approved leitung and filialleiter", async () => {
    const chef = await checkAccountAccess(
      mockClient({
        user: { id: "c1" },
        membership: { company_id: "comp-1", role: "leitung" },
        company: { id: "comp-1", name: "Bäckerei Nord GmbH" },
      }),
    );
    expect(chef).toEqual({
      kind: "company_member",
      userId: "c1",
      companyId: "comp-1",
      companyName: "Bäckerei Nord GmbH",
      role: "leitung",
    });

    const reader = await checkAccountAccess(
      mockClient({
        user: { id: "r1" },
        membership: { company_id: "comp-1", role: "filialleiter" },
        company: { id: "comp-1", name: "Bäckerei Nord GmbH" },
      }),
    );
    expect(reader).toEqual({
      kind: "company_member",
      userId: "r1",
      companyId: "comp-1",
      companyName: "Bäckerei Nord GmbH",
      role: "filialleiter",
    });
  });

  it("fails closed with no_access if signed in without membership or request", async () => {
    expect(await checkAccountAccess(mockClient({ user: { id: "u3" } }))).toEqual({
      kind: "no_access",
      userId: "u3",
    });
  });
});

describe("registration and branch validation", () => {
  it("validates registration inputs", () => {
    expect(validateRegistration("A", "bad", "1234567")).toEqual({
      company: expect.any(String),
      email: expect.any(String),
      password: expect.any(String),
    });
    expect(validateRegistration("Muster GmbH", "chef@muster.de", "Sicher123!")).toEqual({});
  });

  it("validates branch inputs", () => {
    expect(validateBranchInput("A", "Berlin", "-5")).toMatchObject({
      name: expect.any(String),
      area: expect.any(String),
      areaValue: null,
    });
    expect(validateBranchInput("Standort Mitte", "Thale", "420,5")).toEqual({ areaValue: 420.5 });
  });
});
it("distinguishes a setup network error from an anonymous visitor", async () => {
  const visitor = mockClient({ user: null });
  await expect(checkAccountAccess(visitor, { strict: true })).resolves.toEqual({
    kind: "anonymous",
  });
  const outage = new Error("offline");
  visitor.auth.getUser = async () => ({ data: { user: null }, error: outage });
  await expect(checkAccountAccess(visitor, { strict: true })).rejects.toBe(outage);
});
