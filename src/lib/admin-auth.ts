import { supabase } from "@/integrations/supabase/client";

export type AdminAccess = { signedIn: false } | { signedIn: true; isAdmin: boolean };

type AuthClient = {
  auth: { getUser: () => Promise<{ data: { user: unknown } }> };
  rpc: (fn: "tnc_is_platform_admin") => PromiseLike<{ data: unknown; error: unknown }>;
};

/** Role comes only from the server-side RPC; any error counts as "no admin". */
export async function checkAdminAccess(client: AuthClient = supabase as unknown as AuthClient): Promise<AdminAccess> {
  const { data } = await client.auth.getUser();
  if (!data.user) return { signedIn: false };
  const { data: isAdmin, error } = await client.rpc("tnc_is_platform_admin");
  return { signedIn: true, isAdmin: !error && isAdmin === true };
}

export function validateLogin(email: string, password: string): { email?: string; password?: string } {
  const errors: { email?: string; password?: string } = {};
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) errors.email = "Bitte eine gültige E-Mail-Adresse eingeben.";
  if (!password) errors.password = "Bitte das Passwort eingeben.";
  return errors;
}
