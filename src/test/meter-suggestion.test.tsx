import { fireEvent, cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { meterSuggestion, readingPhoto } from "@/lib/reading-photo";
import { MeterSummary, PhotoSuggestion } from "@/components/reader-meter-steps";

const rpc = vi.hoisted(() => vi.fn());
const scanMeter = vi.hoisted(() => vi.fn());
vi.mock("@/integrations/supabase/client", () => ({ supabase: { rpc } }));
vi.mock("@/lib/meter-photo-ocr", () => ({ scanMeter }));

afterEach(cleanup);
const line = (text: string, height = 20, display = text) => ({ text, height, display });

it("preserves electricity and water decimals without inferring the meter scale", () => {
  expect(meterSuggestion([line("Nr. 12345"), line("1.675, 33 kWh")], "strom")).toBe("1.675,33");
  expect(meterSuggestion([line("078,001 m³")], "wasser")).toBe("78,001");
  expect(meterSuggestion([line("00000132 m3")], "wasser")).toBe("132");
  expect(meterSuggestion([line("Nr. 12345"), line("33.342, 12", 80)], "strom")).toBe("33.342,12");
});

it.each(["1.234 kWh", "Nr. 4567", "22,5 m³", "230,0 V", "000721"])(
  "leaves ambiguous input, serial numbers and wrong units to the reader (%s)",
  (text) => {
    expect(meterSuggestion([line(text)], "strom")).toBeNull();
  },
);

it("does not select between two registers on the same display", () => {
  expect(meterSuggestion([line("1234 kWh"), line("1562 kWh")], "strom")).toBeNull();
});

it("uses the color-verified reading with the matching unit on a separate line", () => {
  const plate = [line("65473180", 55), line("230V 500 imp/kWh 10(40) A"), line("50 Hz")];
  expect(meterSuggestion(plate, "strom", "654731,8")).toBe("654.731,8");
  expect(meterSuggestion(plate, "wasser", "654731,8")).toBeNull();
  expect(meterSuggestion([line("m³")], "wasser", "00084,123")).toBe("84,123");
  expect(meterSuggestion([line("6547318 kWh")], "strom", "654731,8")).toBe("654.731,8");
});

it("declines missing or conflicting units and conflicting readings even with a roller value", () => {
  expect(meterSuggestion([line("Nr. 401782")], "strom", "40178,2")).toBeNull();
  expect(meterSuggestion([line("kWh"), line("m3")], "strom", "40178,2")).toBeNull();
  expect(meterSuggestion([line("mm3")], "wasser", "40178,2")).toBeNull();
  expect(meterSuggestion([line("55555 kWh")], "strom", "40178,2")).toBeNull();
});

it("requires a verified scale and unit before accepting a separate whole water register", () => {
  const plate = [line("PN 16 bar"), line("00297"), line("m3")];
  expect(meterSuggestion(plate, "wasser")).toBeNull();
  expect(meterSuggestion(plate, "wasser", "00297")).toBe("297");
  expect(meterSuggestion([line("m³")], "wasser", "01256")).toBe("1.256");
  expect(meterSuggestion([line("00297")], "wasser", "00297")).toBeNull();
  expect(meterSuggestion([line("m²")], "wasser", "00297")).toBeNull();
  expect(meterSuggestion([...plate, line("002,97")], "wasser", "00297")).toBeNull();
  expect(meterSuggestion([...plate, line("002.97")], "wasser", "00297")).toBeNull();
  expect(meterSuggestion([...plate, line("2,97")], "wasser", "00297")).toBeNull();
});

it("checks units on separate lines even for a large digital display", () => {
  const display = [line("1248,6", 80), line("m³")];
  expect(meterSuggestion(display, "wasser")).toBe("1.248,6");
  expect(meterSuggestion(display, "strom")).toBeNull();
  expect(meterSuggestion([line("1248,6", 80), line("kWh")], "wasser")).toBeNull();
});

it("transfers only the confirmed suggestion, and never shows it on a replacement photo", async () => {
  const onAccept = vi.fn();
  const file = new File(["jpeg"], "meter.jpg");
  scanMeter.mockResolvedValue("18,004");
  const { rerender } = render(<PhotoSuggestion file={file} type="wasser" onAccept={onAccept} />);
  const scan = screen.getByRole("button", { name: "Stand aus Foto lesen" });
  expect(scan).toHaveClass("button-gold", "reader-photo-action");
  fireEvent.click(scan);
  const confirm = await screen.findByRole("button", { name: "18,004 m³ übernehmen" });
  expect(confirm).toHaveClass("button-gold", "reader-photo-action");
  expect(screen.getByText("18,004 m³")).toHaveClass("reader-photo-value");
  expect(onAccept).not.toHaveBeenCalled();
  fireEvent.click(confirm);
  expect(onAccept).toHaveBeenCalledExactlyOnceWith("18,004");
  rerender(
    <PhotoSuggestion file={new File(["other"], "meter.jpg")} type="wasser" onAccept={onAccept} />,
  );
  expect(screen.queryByRole("button", { name: "18,004 m³ übernehmen" })).toBeNull();
});

it("loads private photos only on demand by reading ID", async () => {
  const id = "44000000-0000-4000-8000-000000000022";
  rpc
    .mockResolvedValueOnce({ data: "ZmlsZQ==", error: null })
    .mockResolvedValueOnce({ data: null, error: null });
  await expect(readingPhoto(`meter/${id}.jpg`)).resolves.toEqual("data:image/jpeg;base64,ZmlsZQ==");
  expect(rpc).toHaveBeenCalledExactlyOnceWith("tnc_reading_photo", { p_id: id });
  await expect(readingPhoto(`meter/${id}.jpg`)).rejects.toThrow("nicht geladen");
});

it("shows exact usage, including zero, but never invents usage on a first reading or reset", () => {
  const props = {
    previous: { value: 612.11, unit: "m³", recorded_at: "2026-12-01T10:00:00Z" },
    unit: "m³",
    amount: 637.26,
    loading: false,
    invalidTime: false,
    reset: false,
  };
  const { rerender } = render(<MeterSummary {...props} />);
  expect(screen.getByText("25,15 m³")).toBeVisible();
  rerender(<MeterSummary {...props} amount={612.11} />);
  expect(screen.getByText("0 m³")).toBeVisible();
  rerender(<MeterSummary {...props} previous={null} />);
  expect(screen.getByText("Kein Vorwert")).toBeVisible();
  expect(screen.getAllByText("–")).toHaveLength(2);
  rerender(<MeterSummary {...props} amount={1} reset />);
  expect(screen.getByText("–")).toBeVisible();
});
