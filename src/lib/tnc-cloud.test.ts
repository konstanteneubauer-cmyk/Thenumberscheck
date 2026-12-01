import { afterEach, describe, expect, it, vi } from "vitest";
import { checkTncCloudConnection, TNC_SUPABASE_URL, TNC_SUPABASE_PUBLISHABLE_KEY } from "./tnc-cloud";

afterEach(() => vi.unstubAllGlobals());

describe("TNC cloud configuration", () => {
  it("only exposes browser-safe publishable credentials and an HTTPS URL", () => {
    expect(TNC_SUPABASE_URL).toMatch(/^https:\/\/[a-z0-9]+\.supabase\.co$/);
    expect(TNC_SUPABASE_PUBLISHABLE_KEY).toMatch(/^sb_publishable_/);
  });

  it("checks service health without reading customer data", async () => {
    const fetchMock = vi.fn().mockResolvedValue({ ok: true, status: 200 });
    vi.stubGlobal("fetch", fetchMock);
    await expect(checkTncCloudConnection()).resolves.toBe(true);
    expect(fetchMock).toHaveBeenCalledWith(
      TNC_SUPABASE_URL + "/auth/v1/health",
      expect.objectContaining({ method: "GET", headers: expect.objectContaining({ apikey: TNC_SUPABASE_PUBLISHABLE_KEY }) }),
    );
  });

  it("does not claim connection when the health endpoint fails", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: false, status: 401 }));
    await expect(checkTncCloudConnection()).rejects.toThrow("HTTP 401");
  });
});
