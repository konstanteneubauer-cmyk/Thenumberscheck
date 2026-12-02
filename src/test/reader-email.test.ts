import { expect, it } from "vitest";
import { readerEmail } from "@/lib/reader-email";

it("opens a mail draft with intact credentials and a public QR link", () => {
  const url = new URL(readerEmail("test.nord", "Test+&?%#123"));
  expect(url.protocol).toBe("mailto:");
  expect(url.pathname).toBe("");
  expect([...url.searchParams.keys()]).toEqual(["subject", "body"]);
  expect(url.searchParams.get("body")?.replaceAll("\r\n", "\n")).toBe(
    "Link öffnen: https://tnc-insights.de/anmelden\n\nBenutzername: test.nord\nKennwort: Test+&?%#123\n\nQR-Code anzeigen:\nhttps://tnc-insights.de/anmeldung-qr.svg",
  );
});
