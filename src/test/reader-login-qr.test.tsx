import { cleanup, render, screen } from "@testing-library/react";
import QRCode from "qrcode";
import jsQR from "jsqr";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createReaderLoginQr, ReaderLoginQr, READER_LOGIN_URL } from "@/components/reader-login-qr";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

function decodeMatrix({ size, cells }: { size: number; cells: Uint8Array }): string | null {
  const margin = 4;
  const scale = 4;
  const width = (size + margin * 2) * scale;
  const pixels = new Uint8ClampedArray(width * width * 4);
  for (let index = 0; index < width * width; index += 1) {
    pixels[index * 4] = 255;
    pixels[index * 4 + 1] = 255;
    pixels[index * 4 + 2] = 255;
    pixels[index * 4 + 3] = 255;
  }
  for (let row = 0; row < size; row += 1) {
    for (let column = 0; column < size; column += 1) {
      if (!cells[row * size + column]) continue;
      for (let y = 0; y < scale; y += 1) {
        for (let x = 0; x < scale; x += 1) {
          const pixelX = (column + margin) * scale + x;
          const pixelY = (row + margin) * scale + y;
          const offset = (pixelY * width + pixelX) * 4;
          pixels[offset] = 0;
          pixels[offset + 1] = 0;
          pixels[offset + 2] = 0;
        }
      }
    }
  }
  return jsQR(pixels, width, width)?.data ?? null;
}

describe("reader login QR", () => {
  it("decodes to exactly the normal login URL without any access data", () => {
    const decoded = decodeMatrix(createReaderLoginQr());
    expect(decoded).toBe("https://tnc-insights.de/anmelden");
    expect(decoded).toBe(READER_LOGIN_URL);
    const url = new URL(decoded!);
    expect(url.search).toBe("");
    expect(url.hash).toBe("");
    expect(url.username).toBe("");
    expect(url.password).toBe("");
  });

  it("shows the labelled local QR and the safe fallback link", () => {
    render(<ReaderLoginQr />);
    expect(screen.getByRole("heading", { name: "Anmeldung am Handy" })).toBeVisible();
    expect(screen.getByRole("img", { name: `QR-Code für ${READER_LOGIN_URL}` })).toBeVisible();
    expect(screen.getByRole("link", { name: READER_LOGIN_URL })).toHaveAttribute(
      "href",
      READER_LOGIN_URL,
    );
    expect(screen.getByText(/keine Zugangsdaten oder Standortdaten/i)).toBeVisible();
  });

  it("keeps the normal login address usable when QR generation fails", () => {
    vi.spyOn(QRCode, "create").mockImplementation(() => {
      throw new Error("synthetic QR failure");
    });
    render(<ReaderLoginQr />);
    expect(screen.getByRole("alert")).toHaveTextContent("QR-Code konnte nicht erzeugt werden");
    expect(screen.getByRole("link", { name: READER_LOGIN_URL })).toHaveAttribute(
      "href",
      READER_LOGIN_URL,
    );
    expect(screen.queryByRole("img")).not.toBeInTheDocument();
  });
});
