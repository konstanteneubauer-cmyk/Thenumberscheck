import { renderOpenSavingsPanel } from "./render-open-savings-panel";
import { act, cleanup, fireEvent, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { ElectricityOffer } from "@/components/electricity-offer";
import { parseOfferScreenshot, type ImportedOffer } from "@/lib/offer-screenshot";
import { scanOfferScreenshot } from "@/lib/offer-screenshot-ocr";

vi.mock("@/lib/offer-screenshot-ocr", () => ({ scanOfferScreenshot: vi.fn() }));
vi.mock("@tanstack/react-query", () => ({ useQuery: () => ({}) }));
vi.mock("@/lib/site-comparison-data", () => ({ loadComparisonReadings: vi.fn() }));

afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});

const empty = { newRate: "", newBase: "", bonus: "" };

it("liest deutsche Preisdetails mit Einheiten, auch auf Folgezeilen", () => {
  expect(
    parseOfferScreenshot(
      "Arbeitspreis\n0,2758 €/kWh\nGrundgebühr: 14,90 Euro pro Monat\nNeukundenbonus 100 €\nSofort-Bonus 50 €\nBonus gesamt 150 €",
    ),
  ).toEqual({ newRate: "27,58", newBase: "178,8", bonus: "150" });
  expect(
    parseOfferScreenshot(
      "Verbrauchspreis 27,123 Cent pro Kilowattstunde\nGrundpreis 1.234,56 EUR/Jahr\nWechselbonus 0 €",
    ),
  ).toEqual({ newRate: "27,123", newBase: "1234,56", bonus: "0" });
});

it("zählt wiederholte oder zusammengefasste Boni nur einmal", () => {
  expect(
    parseOfferScreenshot(
      "Sofortbonus 20 €\nSofortbonus 20,00 €\nNeukundenbonus: 40 € im ersten Jahr",
    ).bonus,
  ).toBe("60");
  expect(
    parseOfferScreenshot("Gesamtbonus 60 €\nNeukundenbonus 40 €\nSofortbonus 25 €").bonus,
  ).toBe("");
  expect(parseOfferScreenshot("Sofortbonus 20 €\nNeukundenbonus 15 %").bonus).toBe("");
});

it("schlägt Abschläge, unklare Fristen oder bedingte Boni nicht als gesicherte Preise vor", () => {
  expect(
    parseOfferScreenshot(
      "Monatlicher Abschlag 120 €\nPreis im ersten Jahr 1.500 €\nGesamtersparnis 350 €\nGrundpreis 180 €\nArbeitspreis 27,58 €\nBonus bis zu 150 €",
    ),
  ).toEqual(empty);
  expect(parseOfferScreenshot("Grundpreis O,90 € je Monat\nBonus 25 € pro Jahr").bonus).toBe("");
  expect(parseOfferScreenshot("Grundpreis O,90 € je Monat").newBase).toBe("");
  expect(parseOfferScreenshot("Sofortbonus 100 € oder 150 €").bonus).toBe("");
});

it("vermischt keine widersprüchlichen Tarife oder Preisgrundlagen", () => {
  expect(
    parseOfferScreenshot("Arbeitspreis 30 ct/kWh\nGrundpreis 10 €/Monat\nArbeitspreis 40 ct/kWh"),
  ).toEqual(empty);
  expect(
    parseOfferScreenshot("Arbeitspreis netto 30 ct/kWh\nGrundpreis brutto 10 €/Monat"),
  ).toEqual(empty);
});

function form() {
  renderOpenSavingsPanel(
    <ElectricityOffer
      company="c"
      user="u"
      sites={[{ id: "a", name: "A", postalCode: "06502" }]}
      today="2026-12-18"
      prices={undefined}
      currentReadings={[]}
    />,
  );
  fireEvent.click(screen.getByRole("button", { name: "Eigenes Angebot berechnen" }));
}

function select(type = "image/png") {
  fireEvent.change(screen.getByLabelText("Screenshot des Stromangebots"), {
    target: { files: [new File(["example"], "angebot", { type })] },
  });
}

it("übernimmt nur auf Bestätigung, ersetzt alte Angebotswerte und erhält den bisherigen Vertrag", async () => {
  form();
  const old = screen.getByLabelText(/Bisheriger Arbeitspreis/);
  const bonus = screen.getByLabelText(/Zugesagter Wechselbonus/);
  fireEvent.change(old, { target: { value: "31" } });
  fireEvent.change(bonus, { target: { value: "99" } });
  vi.mocked(scanOfferScreenshot).mockResolvedValue({
    newRate: "27,58",
    newBase: "178,8",
    bonus: "",
  });
  select();
  await screen.findByText("Erkannte Werte prüfen");
  expect(bonus).toHaveValue("99");
  fireEvent.click(screen.getByRole("button", { name: "Werte übernehmen" }));
  expect(screen.getByLabelText(/Neuer Arbeitspreis/)).toHaveValue("27,58");
  expect(screen.getByLabelText(/Neuer Grundpreis/)).toHaveValue("178,8");
  expect(bonus).toHaveValue("");
  expect(old).toHaveValue("31");
});

it("ignoriert einen abgebrochenen Import auch bei später Antwort", async () => {
  form();
  let resolve!: (value: ImportedOffer) => void;
  vi.mocked(scanOfferScreenshot).mockImplementation(
    () =>
      new Promise((r) => {
        resolve = r;
      }),
  );
  select();
  await waitFor(() => expect(scanOfferScreenshot).toHaveBeenCalledTimes(1));
  fireEvent.click(screen.getByRole("button", { name: "Abbrechen" }));
  expect(vi.mocked(scanOfferScreenshot).mock.calls[0]![1].aborted).toBe(true);
  await act(async () => {
    resolve({ newRate: "20", newBase: "10", bonus: "50" });
  });
  expect(screen.queryByText("Erkannte Werte prüfen")).toBeNull();
});

it("lässt die manuelle Eingabe bei ungeeigneten Dateien und unlesbaren Bildern verfügbar", async () => {
  form();
  select("application/pdf");
  expect(screen.getByText(/PNG, JPG oder WebP/)).toBeTruthy();
  expect(scanOfferScreenshot).not.toHaveBeenCalled();
  vi.mocked(scanOfferScreenshot).mockResolvedValue(empty);
  select();
  await screen.findByText(/Keine eindeutigen Preisangaben/);
  expect(screen.queryByRole("button", { name: "Werte übernehmen" })).toBeNull();
  expect(screen.getByLabelText(/Neuer Arbeitspreis/)).toBeEnabled();
});
