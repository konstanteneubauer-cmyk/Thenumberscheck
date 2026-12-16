import { readingZoneSuffix } from "./reading-time";
import { isAuthSessionMissingError } from "@supabase/supabase-js";
import { toNumber } from "./setup";
import { supabase } from "@/integrations/supabase/client";

export type RegistrationStatus = "pending" | "approved" | "rejected";

export type AccountAccess =
  | { kind: "anonymous" }
  | { kind: "admin"; userId: string }
  | {
      kind: "company_member";
      userId: string;
      companyId: string;
      companyName: string;
      role: "leitung" | "filialleiter";
    }
  | { kind: "pending"; userId: string; companyName: string; createdAt: string }
  | { kind: "rejected"; userId: string; companyName: string; reviewedAt: string | null }
  | { kind: "no_access"; userId: string };

export type RegistrationRequestRow = {
  id: string;
  user_id: string;
  company_name: string;
  email: string;
  status: RegistrationStatus;
  company_id: string | null;
  created_at: string;
  reviewed_at: string | null;
};

type QueryResult<T> = PromiseLike<{ data: T | null; error: unknown }>;

export type AccountAuthClient = {
  auth: { getUser: () => Promise<{ data: { user: { id: string } | null }; error?: unknown }> };
  rpc: (fn: "tnc_is_platform_admin") => QueryResult<boolean>;
  from: (table: string) => {
    select: (columns: string) => {
      eq: (
        column: string,
        value: string,
      ) => {
        maybeSingle: () => QueryResult<Record<string, unknown>>;
        single: () => QueryResult<Record<string, unknown>>;
        limit?: (count: number) => QueryResult<Array<Record<string, unknown>>>;
      };
    };
  };
};

/**
 * Resolves access strictly from server-side DB tables and RPCs.
 * Never trusts user-editable user_metadata for roles or approval status.
 */
export async function checkAccountAccess(
  client: AccountAuthClient = supabase as unknown as AccountAuthClient,
  options?: { strict: boolean },
): Promise<AccountAccess> {
  const { data: userData, error: userError } = await client.auth.getUser();
  const user = userData?.user;
  if (options?.strict && userError && !isAuthSessionMissingError(userError)) throw userError;
  if (userError || !user) return { kind: "anonymous" };

  const { data: isAdmin, error: adminError } = await client.rpc("tnc_is_platform_admin");
  if (!adminError && isAdmin === true) return { kind: "admin", userId: user.id };

  const memberRes = await client
    .from("company_members")
    .select("company_id, role")
    .eq("user_id", user.id)
    .maybeSingle();

  if (options?.strict && memberRes.error) throw memberRes.error;
  const membership = memberRes.data;
  if (
    !memberRes.error &&
    membership &&
    typeof membership["company_id"] === "string" &&
    (membership["role"] === "leitung" || membership["role"] === "filialleiter")
  ) {
    const companyRes = await client
      .from("companies")
      .select("id, name")
      .eq("id", membership["company_id"])
      .single();
    if (options?.strict && companyRes.error) throw companyRes.error;
    const companyName =
      !companyRes.error && typeof companyRes.data?.["name"] === "string"
        ? companyRes.data["name"]
        : "Ihr Unternehmen";
    return {
      kind: "company_member",
      userId: user.id,
      companyId: membership["company_id"],
      companyName,
      role: membership["role"],
    };
  }

  const reqRes = await client
    .from("registration_requests")
    .select("company_name, status, created_at, reviewed_at")
    .eq("user_id", user.id)
    .maybeSingle();

  if (options?.strict && reqRes.error) throw reqRes.error;
  const req = reqRes.data;
  if (!reqRes.error && req && typeof req["company_name"] === "string") {
    if (req["status"] === "pending") {
      return {
        kind: "pending",
        userId: user.id,
        companyName: req["company_name"],
        createdAt: typeof req["created_at"] === "string" ? req["created_at"] : "",
      };
    }
    if (req["status"] === "rejected") {
      return {
        kind: "rejected",
        userId: user.id,
        companyName: req["company_name"],
        reviewedAt: typeof req["reviewed_at"] === "string" ? req["reviewed_at"] : null,
      };
    }
  }

  return { kind: "no_access", userId: user.id };
}

export function validateRegistration(
  companyName: string,
  email: string,
  password: string,
): { company?: string; email?: string; password?: string } {
  const errors: { company?: string; email?: string; password?: string } = {};
  const trimmed = companyName.trim();
  if (trimmed.length < 2)
    errors.company = "Bitte einen Unternehmensnamen (mindestens 2 Zeichen) eingeben.";
  else if (trimmed.length > 120)
    errors.company = "Der Unternehmensname darf höchstens 120 Zeichen lang sein.";
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim()))
    errors.email = "Bitte eine gültige E-Mail-Adresse eingeben.";
  if (password.length < 8) errors.password = "Bitte ein Passwort mit mindestens 8 Zeichen wählen.";
  return errors;
}

export function validateBranchInput(
  name: string,
  city: string,
  areaRaw: string,
): { name?: string; city?: string; area?: string; areaValue: number | null } {
  const trimmedName = name.trim();
  const trimmedCity = city.trim();
  const trimmedArea = areaRaw.trim();
  const result: { name?: string; city?: string; area?: string; areaValue: number | null } = {
    areaValue: null,
  };

  if (trimmedName.length < 2)
    result.name = "Bitte einen Standortnamen (mindestens 2 Zeichen) eingeben.";
  else if (trimmedName.length > 80)
    result.name = "Der Standortname darf höchstens 80 Zeichen lang sein.";

  if (trimmedCity.length > 80) result.city = "Der Ort darf höchstens 80 Zeichen lang sein.";

  if (trimmedArea) {
    const num = toNumber(trimmedArea);
    if (!Number.isFinite(num) || num <= 0 || num > 1_000_000) {
      result.area = "Bitte eine gültige Fläche größer als 0 eingeben.";
    } else {
      result.areaValue = num;
    }
  }
  return result;
}

export function formatDateDe(iso: string | null | undefined): string {
  if (!iso) return "–";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  const formatted = date.toLocaleString("de-DE", {
    timeZone: "Europe/Berlin",
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
  return formatted + readingZoneSuffix(date);
}
