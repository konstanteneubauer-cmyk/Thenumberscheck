import type { SupabaseClient } from "@supabase/supabase-js";

export function getConfirmationRedirectUrl(origin: string): string {
  return new URL("/anmelden", origin).href;
}

export function needsEmailConfirmation(error: { code?: string | undefined } | null): boolean {
  return error?.code === "email_not_confirmed";
}

export function getAuthEmailError(error: { code?: string | undefined; status?: number | undefined } | null): string | null {
  if (!error) return null;
  if (error.status === 429 || error.code === "over_email_send_rate_limit" || error.code === "over_request_rate_limit") {
    return "Zu viele E-Mail-Anfragen. Bitte warten Sie einige Minuten und versuchen Sie es dann erneut.";
  }
  // Do not disclose account existence through email request errors.
  if (error.code === "user_not_found" || error.code === "email_not_confirmed" || error.code === "email_already_confirmed") return null;
  return "Die E-Mail-Anfrage konnte technisch nicht abgeschlossen werden. Bitte versuchen Sie es später erneut.";
}

export async function requestAuthEmail(
  auth: Pick<SupabaseClient["auth"], "resend" | "resetPasswordForEmail">,
  kind: "signup" | "recovery",
  email: string,
  redirectTo: string,
): Promise<string | null> {
  try {
    const { error } = kind === "signup"
      ? await auth.resend({ type: "signup", email: email.trim(), options: { emailRedirectTo: redirectTo } })
      : await auth.resetPasswordForEmail(email.trim(), { redirectTo });
    return getAuthEmailError(error);
  } catch {
    return "Die E-Mail-Anfrage konnte technisch nicht abgeschlossen werden. Bitte prüfen Sie Ihre Internetverbindung und versuchen Sie es erneut.";
  }
}