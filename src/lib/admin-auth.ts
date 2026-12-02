import { readerAliasPattern } from "./personal-alias";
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

export const LOGIN_ALIAS_PATTERN = /^[A-Za-z0-9._-]{3,30}$/;

export function isEmailIdentifier(value: string): boolean {
  return value.trim().includes("@");
}

export function validateLogin(email: string, password: string): { email?: string; password?: string } {
  const errors: { email?: string; password?: string } = {};
  const id = email.trim();
  const ok = isEmailIdentifier(id) ? /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(id) : readerAliasPattern.test(id);
  if (!ok) errors.email = "Bitte eine gültige E-Mail-Adresse oder einen Benutzernamen eingeben.";
  if (!password) errors.password = "Bitte das Passwort eingeben.";
  return errors;
}

/**
 * Turns the login identifier into the e-mail used for Supabase sign-in.
 * Aliases resolve server-side only together with the correct password, so no
 * e-mail address is ever revealed for a bare alias. Returns null when unknown.
 */
export async function resolveLoginEmail(
  identifier: string,
  password: string,
  client: AuthClient = supabase as unknown as AuthClient,
): Promise<string | null> {
  const id = identifier.trim();
  if (isEmailIdentifier(id)) return id;
  const { data, error } = await client.rpc("tnc_resolve_login_alias", { p_alias: id, p_password: password });
  return !error && typeof data === "string" && data ? data : null;
}

export type AdminRole = "owner" | "deputy" | null;

export async function fetchAdminRole(client: AuthClient = supabase as unknown as AuthClient): Promise<AdminRole> {
  const { data, error } = await client.rpc("tnc_admin_role");
  return !error && (data === "owner" || data === "deputy") ? data : null;
}

export type DeputyStatus = "active" | "pending" | "revoked";

export type DeputyRecord = {
  user_id: string;
  alias: string | null;
  email: string | null;
  status: DeputyStatus;
  created_at: string;
  activated_at: string | null;
};

type SessionAuthClient = AuthClient & {
  auth: AuthClient["auth"] & {
    getSession: () => Promise<{ data: { session: { access_token: string } | null } }>;
  };
};

export function validateLoginAlias(alias: string): string | null {
  const trimmed = alias.trim();
  if (!LOGIN_ALIAS_PATTERN.test(trimmed)) {
    return "Bitte 3 bis 30 Zeichen verwenden (Buchstaben, Ziffern, Punkt, Bindestrich oder Unterstrich).";
  }
  return null;
}

export function validateOptionalLoginAlias(alias: string): string | null {
  if (!alias.trim()) return null;
  return validateLoginAlias(alias);
}

export function validateAliasSetup(
  email: string,
  password: string,
  alias: string,
): { email?: string; password?: string; alias?: string } {
  const errors: { email?: string; password?: string; alias?: string } = {};
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) {
    errors.email = "Bitte Ihre bestehende E-Mail-Adresse eingeben.";
  }
  if (!password) {
    errors.password = "Bitte das Passwort eingeben.";
  }
  const aliasError = validateLoginAlias(alias);
  if (aliasError) {
    errors.alias = aliasError;
  }
  return errors;
}

export type OwnLoginAliasState = {
  alias: string | null;
  requestedAlias: string | null;
};

export async function fetchOwnLoginAlias(
  client: AuthClient = supabase as unknown as AuthClient,
): Promise<OwnLoginAliasState> {
  if (typeof client?.rpc !== "function") {
    return { alias: null, requestedAlias: null };
  }
  const { data, error } = await client.rpc("tnc_get_own_login_alias");
  if (error || !data || typeof data !== "object") {
    return { alias: null, requestedAlias: null };
  }
  const record = data as Record<string, unknown>;
  return {
    alias: typeof record["alias"] === "string" && record["alias"] ? record["alias"] : null,
    requestedAlias:
      typeof record["requested_alias"] === "string" && record["requested_alias"]
        ? record["requested_alias"]
        : null,
  };
}

export async function setOwnLoginAlias(
  alias: string,
  client: AuthClient = supabase as unknown as AuthClient,
): Promise<{ alias: string | null; error: string | null }> {
  const validationError = validateLoginAlias(alias);
  if (validationError) return { alias: null, error: validationError };
  if (typeof client?.rpc !== "function") {
    return { alias: null, error: "Der Benutzername konnte nicht gespeichert werden." };
  }
  const trimmed = alias.trim();
  const { error } = await client.rpc("tnc_set_own_login_alias", { p_alias: trimmed });
  if (error) {
    const msg =
      typeof error === "object" && error !== null && "message" in error && typeof error.message === "string"
        ? error.message.toLowerCase()
        : "";
    if (msg.includes("alias unavailable")) {
      return {
        alias: null,
        error: "Dieser Benutzername ist bereits vergeben. Bitte wählen Sie einen anderen Benutzernamen.",
      };
    }
    if (msg.includes("invalid alias")) {
      return {
        alias: null,
        error: "Bitte 3 bis 30 Zeichen verwenden (Buchstaben, Ziffern, Punkt, Bindestrich oder Unterstrich).",
      };
    }
    if (msg.includes("forbidden")) {
      return {
        alias: null,
        error: "Bitte melden Sie sich zuerst mit Ihrer E-Mail-Adresse und Ihrem Passwort an.",
      };
    }
    return {
      alias: null,
      error: "Der Benutzername konnte nicht gespeichert werden. Bitte versuchen Sie es erneut.",
    };
  }
  return { alias: trimmed, error: null };
}

export async function fetchOwnerDeputies(
  client: AuthClient = supabase as unknown as AuthClient,
): Promise<DeputyRecord[]> {
  const { data, error } = await client.rpc("tnc_owner_list_deputies");
  if (error) throw new Error("Die Stellvertretung konnte nicht geladen werden.");
  return Array.isArray(data) ? (data as DeputyRecord[]) : [];
}

export async function revokeOwnerDeputy(
  userId: string,
  client: AuthClient = supabase as unknown as AuthClient,
): Promise<void> {
  const { error } = await client.rpc("tnc_owner_revoke_deputy", { p_user_id: userId });
  if (error) {
    const msg =
      typeof error === "object" && error !== null && "message" in error && typeof error.message === "string"
        ? error.message.toLowerCase()
        : "";
    if (msg.includes("owner is protected")) {
      throw new Error("Der Hauptadministrator ist geschützt.");
    }
    throw new Error("Die Stellvertretung konnte nicht widerrufen werden.");
  }
}

export async function updateOwnerDeputyAlias(
  userId: string,
  alias: string,
  client: AuthClient = supabase as unknown as AuthClient,
): Promise<void> {
  const validationError = validateLoginAlias(alias);
  if (validationError) throw new Error(validationError);
  const { error } = await client.rpc("tnc_owner_update_deputy_alias", {
    p_user_id: userId,
    p_alias: alias.trim(),
  });
  if (error) {
    const msg =
      typeof error === "object" && error !== null && "message" in error && typeof error.message === "string"
        ? error.message.toLowerCase()
        : "";
    if (msg.includes("alias unavailable")) {
      throw new Error("Dieser Benutzername ist bereits vergeben.");
    }
    if (msg.includes("owner is protected")) {
      throw new Error("Der Hauptadministrator ist geschützt.");
    }
    throw new Error("Der Benutzername konnte nicht geändert werden.");
  }
}

export async function deleteOwnerDeputyAccount(
  userId: string,
  client: SessionAuthClient = supabase as unknown as SessionAuthClient,
  fetchImpl: typeof fetch = fetch,
): Promise<void> {
  if (import.meta.env["VITE_TNC_STATIC"] === "true") {
    throw new Error(
      "Das dauerhafte Entfernen eines Benutzerkontos steht nur in der Server-Ansicht (thenumberscheck.lovable.app) zur Verfügung. Rechte und Einladung können hier sofort widerrufen werden.",
    );
  }
  const { data: sessionData } = await client.auth.getSession();
  const token = sessionData.session?.access_token;
  if (!token) {
    throw new Error("Anmeldung erforderlich.");
  }
  const response = await fetchImpl("/api/owner-delete-deputy", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({ userId }),
  });
  if (!response.ok) {
    let message = "Das Stellvertreterkonto konnte nicht entfernt werden.";
    try {
      const payload = (await response.json()) as { error?: unknown };
      if (typeof payload?.error === "string" && payload.error) {
        message = payload.error;
      }
    } catch {
      // Keep generic message when response is not JSON.
    }
    throw new Error(message);
  }
}
