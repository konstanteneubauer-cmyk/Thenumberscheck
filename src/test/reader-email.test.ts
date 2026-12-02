import { expect, it } from "vitest";
import { readerEmail } from "@/lib/reader-email";
import { createReaderLoginShareText } from "@/lib/reader-login-share";

it("opens a mail draft with intact credentials and a public QR link", () => {
  const message = createReaderLoginShareText("test.nord", "Test+&?%#123");
  const url = new URL(readerEmail(message));
  expect(url.protocol).toBe("mailto:");
  expect(url.pathname).toBe("");
  expect([...url.searchParams.keys()]).toEqual(["subject", "body"]);
  expect(url.searchParams.get("body")?.replaceAll("\r\n", "\n")).toBe(
    message + "\n\nQR-Code anzeigen:\nhttps://tnc-insights.de/anmeldung-qr.svg",
  );
});
