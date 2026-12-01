import { supabase } from "@/integrations/supabase/client";
import type { RegistrationRequestRow } from "@/lib/account-auth";

export type AdminAccess = { signedIn: false } | { signedIn: true; isAdmin: boolean };

export const ADMIN_NAV_ACCESS_QUERY_KEY = ["tnc-admin-nav-access"] as const;
export const ADMIN_PENDING_COUNT_QUERY_KEY = ["tnc-admin-pending-count"] as const;

type AuthClient = {
  auth: { getUser: () => Promise<{ data: { user: unknown } }> };
  rpc: (fn: string, args?: Record<string, unknown>) => PromiseLike<{ data: unknown; error: unknown }>;
};

/** Role comes only from the server-side RPC; any error counts as "no admin". */
export async function checkAdminAccess(client: AuthClient = supabase as unknown as AuthClient): Promise<AdminAccess> {
  const { data } = await client.auth.getUser();
  if (!data.user) return { signedIn: false };
  const { data: isAdmin, error } = await client.rpc("tnc_is_platform_admin");
  return { signedIn: true, isAdmin: !error && isAdmin === true };
}

export async function fetchAdminRegistrationRequests(
  client: AuthClient = supabase as unknown as AuthClient,
): Promise<{ data: RegistrationRequestRow[]; error: string | null }> {
  const { data, error } = await client.rpc("tnc_list_registration_requests");
  if (error) {
    return { data: [], error: "Die Registrierungsanträge konnten nicht geladen werden." };
  }
  return { data: Array.isArray(data) ? (data as RegistrationRequestRow[]) : [], error: null };
}

export async function fetchAdminPendingRequestCount(
  client: AuthClient = supabase as unknown as AuthClient,
): Promise<number | null> {
  const { data, error } = await client.rpc("tnc_count_pending_registration_requests");
  if (error || typeof data !== "number") return null;
  return data;
}

export async function decideRegistrationRequest(
  requestId: string,
  decision: "approve" | "reject",
  client: AuthClient = supabase as unknown as AuthClient,
): Promise<{ error: string | null }> {
  const fn = decision === "approve" ? "tnc_approve_registration_request" : "tnc_reject_registration_request";
  const { error } = await client.rpc(fn, { p_request_id: requestId });
  if (error) {
    const message =
      typeof error === "object" && error !== null && "message" in error && typeof error.message === "string"
        ? error.message
        : "Die Aktion konnte nicht ausgeführt werden.";
    return { error: message };
  }
  return { error: null };
}

export function formatDateShortDe(iso: string | null | undefined): string {
  if (!iso) return "–";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return date.toLocaleDateString("de-DE", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
  });
}

export function validateLogin(email: string, password: string): { email?: string; password?: string } {
  const errors: { email?: string; password?: string } = {};
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) errors.email = "Bitte eine gültige E-Mail-Adresse eingeben.";
  if (!password) errors.password = "Bitte das Passwort eingeben.";
  return errors;
}
