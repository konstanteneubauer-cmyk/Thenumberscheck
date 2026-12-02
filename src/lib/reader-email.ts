import { createReaderLoginShareText } from "./reader-login-share";

const qrUrl = "https://tnc-insights.de/anmeldung-qr.svg";

export function readerEmail(alias: string | null | undefined, startPassword?: string): string {
  const message = createReaderLoginShareText(alias, startPassword, "email");
  const subject = encodeURIComponent("Ihr Zugang zu TheNumbersCheck");
  const body = encodeURIComponent((message + "\n\nQR-Code anzeigen:\n" + qrUrl).replace(/\r?\n/g, "\r\n"));
  return `mailto:?subject=${subject}&body=${body}`;
}
