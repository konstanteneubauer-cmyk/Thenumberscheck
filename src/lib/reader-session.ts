import { z } from "zod";

const sessionIdSchema = z.string().uuid();

// The server validates the complete bearer token with Supabase Auth before using this claim.
export function sessionIdFromAccessToken(token: string): string | null {
  try {
    const encoded = token.split(".")[1];
    if (!encoded) return null;
    const base64 = encoded.replace(/-/g, "+").replace(/_/g, "/");
    const padded = base64.padEnd(Math.ceil(base64.length / 4) * 4, "=");
    const payload: unknown = JSON.parse(atob(padded));
    if (!payload || typeof payload !== "object") return null;
    const parsed = sessionIdSchema.safeParse((payload as Record<string, unknown>)["session_id"]);
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}
