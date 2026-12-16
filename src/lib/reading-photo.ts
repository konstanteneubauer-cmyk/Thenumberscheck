import { supabase } from "@/integrations/supabase/client";
import { formatReadingValue, parseReadingValue, validateReadingAmount } from "./reading-value";

export function meterUnits(text: string) {
  // The text pass can merge the pulse rating and unit (e.g. "impkWh").
  // Keep longer metric units intact so "mm3" cannot be read as "m3".
  return text.match(/(?:kwh|[a-z]*m[3³])(?=\W|$)/gi) ?? [];
}

// Prefer a single reading with the correct unit. When small print is
// illegible, consider only a clearly larger display with a decimal comma.
// Mechanical registers supply a visually verified scale. The unit may be
// printed below the register on the rating plate.
export function meterSuggestion(
  lines: { text: string; display: string; height: number }[],
  type: "strom" | "wasser",
  roller?: string,
): string | null {
  const candidates = new Set<string>();
  const unit = type === "strom" ? /^kwh$/i : /^m[3³]$/i;
  const units = lines.flatMap((line) => meterUnits(line.text));
  if (units.some((label) => !unit.test(label))) return null;
  if (roller) {
    if (!units.length || validateReadingAmount({ value: roller, readingType: type })) return null;
    candidates.add(formatReadingValue(parseReadingValue(roller)));
  }
  const normalize = (s: string) => s.trim().replace(/([.,])\s+(?=\d)/g, "$1");
  const [biggest, second] = [...lines].sort((a, b) => b.height - a.height);
  for (const line of lines) {
    const text = normalize(line.text);
    // Never strip a possible decimal mark from a whole-register suggestion.
    if (roller && !roller.includes(",")) {
      for (const [number] of text.matchAll(/\d+[.,]\d+/g)) {
        if (Number(number.replace(/[.,]/, "")) === Number(roller)) return null;
      }
    }
    const match = text.match(/^(\d[\d.,]*)\s*(kwh|m[3³])$/i);
    let value = match?.[1];
    if (match?.[2]) {
      if (!unit.test(match[2])) return null;
      // Text OCR loses the color boundary when it reads the very same digits.
      if (roller && value === roller.replace(",", "")) continue;
    } else if (line === biggest && line.height > 1.5 * (second?.height ?? 0)) {
      const display = normalize(line.display);
      if (
        /^[\d.]+,\d+$/.test(display) &&
        text.startsWith(display) &&
        !/\d|\b(?:v|a|w|kw|hz|bar)\b/i.test(text.slice(display.length))
      )
        value = display;
    }
    if (!value) continue;
    if (validateReadingAmount({ value, readingType: type }) || /^\d{1,3}\.\d{3}$/.test(value))
      return null;
    candidates.add(formatReadingValue(parseReadingValue(value)));
  }
  return candidates.size === 1 ? [...candidates][0]! : null;
}

// Only send the re-encoded JPEG. File names, metadata and local preview URLs
// do not belong in the meter reading, realtime messages or browser storage.
export function encodeMeterPhoto(file: File): Promise<string> {
  if (file.type !== "image/jpeg" || !file.size || file.size > 512 * 1024) {
    throw new Error("Bitte ein neues Zählerfoto aufnehmen oder das Foto entfernen.");
  }
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    const fail = () =>
      reject(new Error("Das Foto konnte nicht gelesen werden. Bitte erneut aufnehmen."));
    reader.onabort = reader.onerror = fail;
    reader.onload = () => {
      const data = String(reader.result).split(",")[1];
      if (data) resolve(data);
      else fail();
    };
    reader.readAsDataURL(file);
  });
}

export async function readingPhoto(path: string) {
  const id = /^meter\/([0-9a-f-]{36})\.jpg$/.exec(path)?.[1];
  if (id) {
    // Load on demand, through the same branch access check as the reading.
    const client = supabase as unknown as {
      rpc(
        name: "tnc_reading_photo",
        params: { p_id: string },
      ): PromiseLike<{
        data: string | null;
        error: unknown;
      }>;
    };
    const { data, error } = await client.rpc("tnc_reading_photo", { p_id: id });
    if (error || !data) throw new Error("Das Foto konnte nicht geladen werden.");
    return "data:image/jpeg;base64," + data;
  }
  // Retain support for existing Storage objects.
  const { data, error } = await supabase.storage
    .from("tnc-reading-photos")
    .createSignedUrl(path, 300);
  if (error) throw error;
  return data.signedUrl;
}
