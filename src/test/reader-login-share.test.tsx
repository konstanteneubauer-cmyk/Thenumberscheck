import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ReaderLoginShare } from "@/components/reader-login-share";
import {
  createReaderLoginShareText,
  isReaderShareCancellation,
  READER_LOGIN_URL,
} from "@/lib/reader-login-share";

const share = vi.fn();
const writeText = vi.fn();

beforeEach(() => {
  vi.clearAllMocks();
  Object.defineProperty(navigator, "share", { configurable: true, value: share });
  Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });
});

afterEach(cleanup);

describe("reader login sharing", () => {
  it("builds exactly the alias and normal login URL without any other account data", () => {
    expect(createReaderLoginShareText("  test.ablesung  ")).toBe(
      `Bitte rufe folgenden Link auf:\n${READER_LOGIN_URL}\n\nBenutzername: test.ablesung`,
    );
    expect(createReaderLoginShareText("test.ablesung")).not.toContain("Start!234");
  });

  it("rejects missing or invalid aliases instead of creating a wrong message", () => {
    expect(() => createReaderLoginShareText(null)).toThrow("kein gültiger Benutzername");
    expect(() => createReaderLoginShareText("xx")).toThrow("kein gültiger Benutzername");
    expect(() => createReaderLoginShareText("nicht verfügbar")).toThrow(
      "kein gültiger Benutzername",
    );
  });

  it("opens native sharing with only the checked text", async () => {
    share.mockResolvedValue(undefined);
    render(<ReaderLoginShare alias="test.ablesung" />);
    fireEvent.click(screen.getByRole("button", { name: "Anmeldedaten teilen" }));

    await waitFor(() =>
      expect(share).toHaveBeenCalledWith({
        text: `Bitte rufe folgenden Link auf:\n${READER_LOGIN_URL}\n\nBenutzername: test.ablesung`,
      }),
    );
    expect(share.mock.calls[0]?.[0]).not.toHaveProperty("url");
    expect(share.mock.calls[0]?.[0]).not.toHaveProperty("title");
    expect(writeText).not.toHaveBeenCalled();
    expect(await screen.findByRole("status")).toHaveTextContent("zum Teilen übergeben");
  });

  it("does not copy or show success when the person cancels sharing", async () => {
    share.mockRejectedValue(new DOMException("cancelled", "AbortError"));
    render(<ReaderLoginShare alias="test.ablesung" />);
    fireEvent.click(screen.getByRole("button", { name: "Anmeldedaten teilen" }));

    expect(await screen.findByRole("status")).toHaveTextContent(
      "Teilen abgebrochen. Es wurde nichts kopiert.",
    );
    expect(writeText).not.toHaveBeenCalled();
    expect(screen.queryByRole("textbox", { name: "Anmeldedaten zum Kopieren" })).toBeNull();
    expect(screen.queryByText(/zum Teilen übergeben/)).toBeNull();
    expect(isReaderShareCancellation(new DOMException("cancelled", "AbortError"))).toBe(true);
  });

  it("offers the exact text for copying when native sharing is unavailable", async () => {
    Object.defineProperty(navigator, "share", { configurable: true, value: undefined });
    writeText.mockResolvedValue(undefined);
    render(<ReaderLoginShare alias="test.ablesung" />);
    fireEvent.click(screen.getByRole("button", { name: "Anmeldedaten teilen" }));

    const textbox = await screen.findByRole("textbox", { name: "Anmeldedaten zum Kopieren" });
    expect(textbox).toHaveValue(createReaderLoginShareText("test.ablesung"));
    fireEvent.click(screen.getByRole("button", { name: "Text kopieren" }));
    await waitFor(() => expect(writeText).toHaveBeenCalledWith(shareText()));
    expect(await screen.findByRole("status")).toHaveTextContent("Nachricht kopiert");
  });

  it("offers the same copy fallback after a technical sharing failure", async () => {
    share.mockRejectedValue(new Error("synthetic share failure"));
    render(<ReaderLoginShare alias="test.ablesung" />);
    fireEvent.click(screen.getByRole("button", { name: "Anmeldedaten teilen" }));

    expect(await screen.findByRole("textbox", { name: "Anmeldedaten zum Kopieren" })).toHaveValue(
      shareText(),
    );
    expect(writeText).not.toHaveBeenCalled();
  });

  it("selects the text for manual copying when the clipboard is denied", async () => {
    Object.defineProperty(navigator, "share", { configurable: true, value: undefined });
    writeText.mockRejectedValue(new Error("clipboard denied"));
    render(<ReaderLoginShare alias="test.ablesung" />);
    fireEvent.click(screen.getByRole("button", { name: "Anmeldedaten teilen" }));
    fireEvent.click(await screen.findByRole("button", { name: "Text kopieren" }));

    expect(await screen.findByRole("alert")).toHaveTextContent("Text ist markiert");
    const textbox = screen.getByRole("textbox", { name: "Anmeldedaten zum Kopieren" });
    expect(textbox).toHaveFocus();
    expect(textbox).toHaveValue(shareText());
  });

  it("never shares a revoked access", () => {
    render(<ReaderLoginShare alias="test.ablesung" active={false} />);
    expect(screen.getByRole("button", { name: "Anmeldedaten teilen" })).toBeDisabled();
    expect(screen.getByText("Gesperrte Zugänge können nicht geteilt werden.")).toBeVisible();
    expect(share).not.toHaveBeenCalled();
  });

  it("never shares an invalid alias", () => {
    render(<ReaderLoginShare alias="nicht verfügbar" />);
    expect(screen.getByRole("button", { name: "Anmeldedaten teilen" })).toBeDisabled();
    expect(share).not.toHaveBeenCalled();
  });
});

function shareText(): string {
  return `Bitte rufe folgenden Link auf:\n${READER_LOGIN_URL}\n\nBenutzername: test.ablesung`;
}
