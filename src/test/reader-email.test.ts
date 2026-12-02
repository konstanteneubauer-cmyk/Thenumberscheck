import { expect, it, vi } from "vitest";
import QRCode from "qrcode";
import { readerEmail } from "@/lib/reader-email";
import { createReaderLoginShareText, READER_LOGIN_URL } from "@/lib/reader-login-share";

it("embeds the login QR and complete credentials in an editable email", async () => {
  const png = "iVBORw0KGgo=";
  const qr = vi.spyOn(QRCode, "toDataURL").mockResolvedValue("data:image/png;base64," + png);
  try {
    const message = createReaderLoginShareText("test.nord", "Start<&123");
    const file = await readerEmail(message);
    const raw = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result));
      reader.onerror = reject;
      reader.readAsText(file);
    });
    const parts = raw.split("Content-Transfer-Encoding: base64\r\n\r\n").slice(1);
    const decoded = parts.slice(0, 2).map(p => atob(p.split("\r\n--")[0].replace(/\s/g, "")));
    expect(decoded[0]).toBe(message);
    expect(decoded[1]).toContain("Start&lt;&amp;123");
    expect(decoded[1]).toContain('src="cid:tnc-login"');
    expect(raw).toContain("Content-ID: <tnc-login>");
    expect(raw).toContain(png);
    expect(qr).toHaveBeenCalledWith(READER_LOGIN_URL, expect.any(Object));
  } finally {
    qr.mockRestore();
  }
});
