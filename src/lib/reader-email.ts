import QRCode from "qrcode";
import { READER_LOGIN_URL } from "./reader-login-share";

const encode = (s: string) => {
  const bytes = new TextEncoder().encode(s);
  return btoa(Array.from(bytes, (b) => String.fromCharCode(b)).join(""));
};
const wrap = (s: string) => s.match(/.{1,76}/g)?.join("\r\n") ?? "";

export async function readerEmail(message: string): Promise<Blob> {
  const data = await QRCode.toDataURL(READER_LOGIN_URL, { width: 240, margin: 4 });
  const image = data.split(",")[1];
  if (!image) throw new Error("QR-Code fehlt");
  const escaped = message.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
  const body = escaped.replace(READER_LOGIN_URL, `<a href="${READER_LOGIN_URL}">${READER_LOGIN_URL}</a>`).replaceAll("\n", "<br>");
  const html = `<html><body><p>${body}</p><p>Anmeldung am Handy</p><img src="cid:tnc-login" alt="QR-Code zur TNC-Anmeldung" width="240" height="240"></body></html>`;
  const lines = [
    "X-Unsent: 1", "Subject: Ihr Zugang zu TheNumbersCheck", "MIME-Version: 1.0",
    'Content-Type: multipart/related; boundary="tnc-related"', "", "--tnc-related",
    'Content-Type: multipart/alternative; boundary="tnc-alt"', "", "--tnc-alt",
    "Content-Type: text/plain; charset=UTF-8", "Content-Transfer-Encoding: base64", "",
    wrap(encode(message)), "--tnc-alt", "Content-Type: text/html; charset=UTF-8",
    "Content-Transfer-Encoding: base64", "", wrap(encode(html)), "--tnc-alt--", "--tnc-related",
    'Content-Type: image/png; name="TNC-Anmeldung.png"', "Content-ID: <tnc-login>",
    'Content-Disposition: inline; filename="TNC-Anmeldung.png"', "Content-Transfer-Encoding: base64",
    "", wrap(image), "--tnc-related--", "",
  ];
  return new Blob([lines.join("\r\n")], { type: "message/rfc822" });
}
