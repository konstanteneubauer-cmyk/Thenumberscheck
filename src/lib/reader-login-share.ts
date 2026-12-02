import { validateLoginAlias } from "@/lib/admin-auth";

export const READER_LOGIN_URL = "https://tnc-insights.de/anmelden";

export function createReaderLoginShareText(alias: string | null | undefined): string {
  const normalizedAlias = alias?.trim() ?? "";
  if (validateLoginAlias(normalizedAlias)) {
    throw new Error("Für diesen Zugang ist kein gültiger Benutzername hinterlegt.");
  }
  return `Benutzername: ${normalizedAlias}\nAnmeldung: ${READER_LOGIN_URL}`;
}

export function isReaderShareCancellation(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "name" in error &&
    error.name === "AbortError"
  );
}
