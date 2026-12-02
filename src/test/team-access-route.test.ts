import { beforeEach, describe, expect, it, vi } from "vitest";

const createClient = vi.hoisted(() => vi.fn());
const getUser = vi.hoisted(() => vi.fn());
const callerRpc = vi.hoisted(() => vi.fn());
const adminRpc = vi.hoisted(() => vi.fn());

vi.mock("@supabase/supabase-js", () => ({ createClient }));
vi.mock("@/integrations/supabase/client.server", () => ({
  supabaseAdmin: {
    rpc: adminRpc,
    auth: { admin: { createUser: vi.fn(), deleteUser: vi.fn(), updateUserById: vi.fn() } },
  },
}));

import { handlePost } from "@/routes/api/public/team-access";

const userId = "11111111-1111-4111-8111-111111111111";
const otherUserId = "22222222-2222-4222-8222-222222222222";
const sessionId = "33333333-3333-4333-8333-333333333333";

function accessToken(): string {
  const payload = btoa(JSON.stringify({ sub: userId, session_id: sessionId }))
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
  return `header.${payload}.signature`;
}

function request(body: Record<string, unknown>, token: string | null = accessToken()): Request {
  return new Request("https://thenumberscheck.lovable.app/api/public/team-access", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: JSON.stringify(body),
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  process.env["SUPABASE_URL"] = "https://example.supabase.co";
  process.env["SUPABASE_PUBLISHABLE_KEY"] = "publishable-test-key";
  createClient.mockReturnValue({ auth: { getUser }, rpc: callerRpc });
  getUser.mockResolvedValue({ data: { user: { id: userId } }, error: null });
  adminRpc.mockResolvedValue({ error: null });
});

describe("team access password proof endpoint", () => {
  it("rejects an unauthenticated direct completion without touching admin state", async () => {
    const response = await handlePost(request({ action: "complete-password-change" }, null));
    expect(response.status).toBe(401);
    expect(adminRpc).not.toHaveBeenCalled();
  });

  it("uses only the validated caller and token session, never a requested identity", async () => {
    const response = await handlePost(
      request({ action: "complete-password-change", userId: otherUserId, sessionId: otherUserId }),
    );
    expect(response.status).toBe(200);
    expect(adminRpc).toHaveBeenCalledWith("tnc_reader_complete_password_change", {
      p_user_id: userId,
      p_session_id: sessionId,
    });
  });

  it("checks the fresh session before allowing the browser password update", async () => {
    const response = await handlePost(request({ action: "prepare-password-change" }));
    expect(response.status).toBe(200);
    expect(adminRpc).toHaveBeenCalledWith("tnc_reader_assert_password_change_session", {
      p_user_id: userId,
      p_session_id: sessionId,
    });
    expect(await response.json()).toEqual({ ok: true });
  });

  it("rejects an old pre-reset session without releasing the reader", async () => {
    adminRpc.mockResolvedValue({ error: { message: "newer login required" } });
    const response = await handlePost(request({ action: "complete-password-change" }));
    expect(response.status).toBe(409);
    expect((await response.json()).error).toContain("neu mit dem Startkennwort");
  });

  it("rejects completion when Auth has no changed password hash", async () => {
    adminRpc.mockResolvedValue({ error: { message: "password change not proven" } });
    const response = await handlePost(request({ action: "complete-password-change" }));
    expect(response.status).toBe(409);
    expect((await response.json()).error).toContain("nicht nachgewiesen");
  });
});
