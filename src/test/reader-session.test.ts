import { describe, expect, it } from "vitest";
import { sessionIdFromAccessToken } from "@/lib/reader-session";

const sessionId = "11111111-1111-4111-8111-111111111111";

function tokenWithPayload(payload: unknown): string {
  return `header.${btoa(JSON.stringify(payload)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "")}.signature`;
}

describe("reader session evidence", () => {
  it("accepts only the session id from the validated token payload", () => {
    expect(sessionIdFromAccessToken(tokenWithPayload({ session_id: sessionId }))).toBe(sessionId);
  });

  it("rejects missing, malformed and forged non-uuid session claims", () => {
    expect(sessionIdFromAccessToken(tokenWithPayload({}))).toBeNull();
    expect(sessionIdFromAccessToken(tokenWithPayload({ session_id: "old-session" }))).toBeNull();
    expect(sessionIdFromAccessToken("not-a-jwt")).toBeNull();
    expect(sessionIdFromAccessToken("header.not-json.signature")).toBeNull();
  });
});
