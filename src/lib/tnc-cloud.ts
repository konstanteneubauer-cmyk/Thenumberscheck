/**
 * TheNumbersCheck's own Supabase Free project.
 * This is ONLY a browser-safe publishable key. Never add secret/service-role keys here.
 * No table access or user impersonation is performed by the connectivity check.
 */
export const TNC_SUPABASE_URL = "https://ykrwcqrcaxibnawoymcx.supabase.co";
export const TNC_SUPABASE_PUBLISHABLE_KEY = "sb_publishable_X4UNDlPzCkKKEffDgsT9pw_URjCT4Sp";

/** Safe health check that does not read or write customer data. */
export async function checkTncCloudConnection(signal?: AbortSignal): Promise<boolean> {
  const response = await fetch(`${TNC_SUPABASE_URL}/auth/v1/health`, {
    method: "GET",
    headers: {
      "apikey": TNC_SUPABASE_PUBLISHABLE_KEY,
      "Accept": "application/json",
    },
    cache: "no-store",
    signal: signal ?? null,
  });
  if (!response.ok) throw new Error(`Supabase hat HTTP ${response.status} zurückgegeben.`);
  return true;
}
