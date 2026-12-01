export const PRODUCTION_RESET_REDIRECT_URL = "https://tnc-insights.de/passwort-neu";

export const PASSWORD_RESET_REQUEST_NOTICE =
  "Wenn zu dieser E-Mail-Adresse ein Konto besteht, erhalten Sie einen Link zum Zurücksetzen Ihres Passworts.";

export const PASSWORD_RESET_SUCCESS_NOTICE =
  "Ihr neues Passwort wurde gespeichert. Sie können sich jetzt damit anmelden.";

export type RecoveryLinkParams =
  | { kind: "error"; code: string; description: string }
  | { kind: "pkce_code"; code: string }
  | { kind: "token_hash"; tokenHash: string; otpType: "recovery" | "invite" }
  | { kind: "implicit_recovery" }
  | { kind: "none" };

export function getPasswordResetRedirectUrl(origin?: string, baseUrl = "/"): string {
  if (!origin) return PRODUCTION_RESET_REDIRECT_URL;
  try {
    const parsed = new URL(origin);
    if (parsed.hostname === "tnc-insights.de" || parsed.hostname === "www.tnc-insights.de") {
      return PRODUCTION_RESET_REDIRECT_URL;
    }
    const normalizedBase = baseUrl.endsWith("/") ? baseUrl : `${baseUrl}/`;
    return new URL("passwort-neu", new URL(normalizedBase, parsed.origin)).href;
  } catch {
    return PRODUCTION_RESET_REDIRECT_URL;
  }
}

export function validateResetEmail(email: string): string | undefined {
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) {
    return "Bitte eine gültige E-Mail-Adresse eingeben.";
  }
  return undefined;
}

export function validateNewPassword(
  password: string,
  confirmPassword: string,
): { password?: string; confirmPassword?: string } {
  const errors: { password?: string; confirmPassword?: string } = {};
  if (password.length < 8) {
    errors.password = "Bitte ein neues Passwort mit mindestens 8 Zeichen wählen.";
  }
  if (!confirmPassword) {
    errors.confirmPassword = "Bitte das neue Passwort wiederholen.";
  } else if (password !== confirmPassword) {
    errors.confirmPassword = "Die beiden Passwörter stimmen nicht überein.";
  }
  return errors;
}

export function parseRecoveryLinkParams(search: string, hash: string): RecoveryLinkParams {
  const queryParams = new URLSearchParams(search.startsWith("?") ? search.slice(1) : search);
  const hashParams = new URLSearchParams(hash.startsWith("#") ? hash.slice(1) : hash);

  const errorCode = hashParams.get("error_code") ?? queryParams.get("error_code") ?? hashParams.get("error") ?? queryParams.get("error");
  if (errorCode) {
    return {
      kind: "error",
      code: errorCode,
      description: hashParams.get("error_description") ?? queryParams.get("error_description") ?? "",
    };
  }

  const code = queryParams.get("code");
  if (code) return { kind: "pkce_code", code };

  const tokenHash = queryParams.get("token_hash");
  const queryType = queryParams.get("type");
  if (tokenHash && (queryType === "recovery" || queryType === "invite")) {
    return { kind: "token_hash", tokenHash, otpType: queryType };
  }

  const hashType = hashParams.get("type");
  if (hashType === "recovery" || hashType === "invite") {
    return { kind: "implicit_recovery" };
  }

  return { kind: "none" };
}

export function isInviteLinkParams(search: string, hash: string): boolean {
  const queryParams = new URLSearchParams(search.startsWith("?") ? search.slice(1) : search);
  const hashParams = new URLSearchParams(hash.startsWith("#") ? hash.slice(1) : hash);
  return queryParams.get("type") === "invite" || hashParams.get("type") === "invite";
}

export function extractImplicitSessionTokens(hash: string): { accessToken: string; refreshToken: string } | null {
  const hashParams = new URLSearchParams(hash.startsWith("#") ? hash.slice(1) : hash);
  const accessToken = hashParams.get("access_token");
  const refreshToken = hashParams.get("refresh_token");
  if (!accessToken || !refreshToken) return null;
  return { accessToken, refreshToken };
}

const INITIAL_URL_CAPTURE =
  typeof window !== "undefined"
    ? { pathname: window.location.pathname, search: window.location.search, hash: window.location.hash }
    : null;

/**
 * Returns the current URL search/hash, falling back to the initial capture from module load
 * if Supabase's URL session detector already stripped the hash before the route mounted.
 */
export function getPasswordLinkLocation(
  currentPathname: string,
  currentSearch: string,
  currentHash: string,
): { search: string; hash: string } {
  if (currentSearch || currentHash) {
    return { search: currentSearch, hash: currentHash };
  }
  if (
    INITIAL_URL_CAPTURE &&
    INITIAL_URL_CAPTURE.pathname === currentPathname &&
    (INITIAL_URL_CAPTURE.search || INITIAL_URL_CAPTURE.hash)
  ) {
    return { search: INITIAL_URL_CAPTURE.search, hash: INITIAL_URL_CAPTURE.hash };
  }
  return { search: currentSearch, hash: currentHash };
}