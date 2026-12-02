import { useMemo } from "react";
import QRCode from "qrcode";
import { QrCode } from "lucide-react";
import { READER_LOGIN_URL } from "@/lib/reader-login-share";

export { READER_LOGIN_URL } from "@/lib/reader-login-share";

export type ReaderLoginQrMatrix = {
  size: number;
  cells: Uint8Array;
  path: string;
};

export function createReaderLoginQr(): ReaderLoginQrMatrix {
  const qr = QRCode.create(READER_LOGIN_URL, { errorCorrectionLevel: "M" });
  const size = qr.modules.size;
  const cells = Uint8Array.from(qr.modules.data);
  const segments: string[] = [];
  for (let row = 0; row < size; row += 1) {
    for (let column = 0; column < size; column += 1) {
      if (cells[row * size + column]) segments.push(`M${column} ${row}h1v1h-1z`);
    }
  }
  return { size, cells, path: segments.join("") };
}

export function ReaderLoginQr() {
  const result = useMemo(() => {
    try {
      return { qr: createReaderLoginQr(), error: false };
    } catch {
      return { qr: null, error: true };
    }
  }, []);

  return (
    <section className="reader-login-qr" aria-labelledby="reader-login-qr-title">
      <h3 id="reader-login-qr-title">
        <QrCode size={21} />
        Anmeldung am Handy
      </h3>
      {result.qr ? (
        <div className="reader-login-qr-frame">
          <svg
            viewBox={`-4 -4 ${result.qr.size + 8} ${result.qr.size + 8}`}
            role="img"
            aria-label={`QR-Code für ${READER_LOGIN_URL}`}
          >
            <rect
              x="-4"
              y="-4"
              width={result.qr.size + 8}
              height={result.qr.size + 8}
              className="reader-login-qr-background"
            />
            <path d={result.qr.path} className="reader-login-qr-modules" />
          </svg>
        </div>
      ) : null}
      {result.error ? (
        <p role="alert" className="reader-login-qr-error">
          Der QR-Code konnte nicht erzeugt werden. Verwenden Sie bitte die Anmeldeadresse.
        </p>
      ) : (
        <p>Mit der Handykamera scannen und anschließend normal anmelden.</p>
      )}
      <a href={READER_LOGIN_URL} target="_blank" rel="noreferrer">
        {READER_LOGIN_URL}
      </a>
      <small>Nur die Anmeldeadresse – keine Zugangsdaten oder Standortdaten im QR-Code.</small>
    </section>
  );
}
