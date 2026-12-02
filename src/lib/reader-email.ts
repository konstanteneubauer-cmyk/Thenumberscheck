const qrUrl = "https://tnc-insights.de/anmeldung-qr.svg";

export function readerEmail(message: string): string {
  const subject = encodeURIComponent("Ihr Zugang zu TheNumbersCheck");
  const body = encodeURIComponent((message + "\n\nQR-Code anzeigen:\n" + qrUrl).replace(/\r?\n/g, "\r\n"));
  return `mailto:?subject=${subject}&body=${body}`;
}
