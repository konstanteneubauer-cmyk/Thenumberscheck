import { readerAliasPattern } from "./personal-alias";

export const READER_LOGIN_URL = "https://tnc-insights.de/anmelden";

export function createReaderLoginShareText(alias: string | null | undefined, startPassword?: string, channel?: "email"): string {
  const normalizedAlias = alias?.trim() ?? "";
  if (!readerAliasPattern.test(normalizedAlias)) {
    throw new Error("Für diesen Zugang ist kein gültiger Benutzername hinterlegt.");
  }
  const intro = channel === "email" ? "Link öffnen: " : "Bitte rufe folgenden Link auf:\n";
  const text = `${intro}${READER_LOGIN_URL}\n\nBenutzername: ${normalizedAlias}`;
  return startPassword ? `${text}\nKennwort: ${startPassword}` : text;
}

export function isReaderShareCancellation(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "name" in error &&
    error.name === "AbortError"
  );
}
