import { createWorker, OEM, PSM } from "tesseract.js";
import workerPath from "tesseract.js/dist/worker.min.js?url";
import corePath from "tesseract.js-core/tesseract-core-lstm.wasm.js?url";
import model from "@tesseract.js-data/eng/4.0.0_best_int/eng.traineddata.gz?url";
import {
  extraDigitPass,
  findRollers,
  isPartialRollerLine,
  rollerCanvas,
  rollerValue,
} from "./meter-rollers";
import { meterSuggestion, meterUnits } from "./reading-photo";

async function photoPixels(file: File) {
  const image = new Image();
  const url = URL.createObjectURL(file);
  try {
    image.src = url;
    await image.decode();
    const canvas = document.createElement("canvas");
    canvas.width = image.naturalWidth;
    canvas.height = image.naturalHeight;
    const context = canvas.getContext("2d")!;
    context.drawImage(image, 0, 0);
    return { canvas, image: context.getImageData(0, 0, canvas.width, canvas.height) };
  } finally {
    URL.revokeObjectURL(url);
  }
}

// Lazy, on-device OCR. Only static TNC assets are fetched. Do not send images
// to an AI gateway or to the application from which the capture UI was adapted.
export async function scanMeter(file: File, signal: AbortSignal, type: "strom" | "wasser") {
  signal.throwIfAborted();
  const worker = await createWorker("eng", OEM.LSTM_ONLY, {
    langPath: new URL(".", new URL(model, window.location.href)).href,
    workerPath,
    corePath,
    workerBlobURL: false,
    cacheMethod: "none",
    errorHandler: () => {
      /* Display a manual-entry hint in the form. */
    },
  });
  const terminate = () => void worker.terminate();
  try {
    signal.throwIfAborted();
    signal.addEventListener("abort", terminate, { once: true });
    await worker.setParameters({ tessedit_pageseg_mode: PSM.SPARSE_TEXT });
    const result = await worker.recognize(file, {}, { blocks: true, text: true });
    const lines =
      result.data.blocks?.flatMap((block) =>
        block.paragraphs.flatMap((paragraph) => paragraph.lines),
      ) ?? [];
    const textLines = lines.map(({ text, bbox, words }) => ({
      text,
      height: bbox.y1 - bbox.y0,
      display: words
        .filter((w) => w.bbox.y1 - w.bbox.y0 >= (bbox.y1 - bbox.y0) * 0.65)
        .map((w) => w.text)
        .join(" "),
    }));
    signal.throwIfAborted();
    const { image, canvas } = await photoPixels(file);
    signal.throwIfAborted();
    const strips = findRollers(image, type);
    if (strips === undefined) return meterSuggestion(textLines, type);
    if (strips === null) return null;

    // On light water registers the exponent is often on another OCR line.
    // Read each character separately, allowing other letters and powers to compete.
    const register = strips[0];
    if (register.unit) {
      await worker.setParameters({
        tessedit_pageseg_mode: PSM.SINGLE_CHAR,
        tessedit_char_whitelist: "0123456789abcdefghijklmnopqrstuvwxyz",
      });
      const label = "m3";
      for (const i of [0, 1] as const) {
        // A fuzzy edge can lower confidence in the tiny exponent. Only
        // retry a matching character, never pick between different units.
        for (const strip of strips) {
          signal.throwIfAborted();
          if (!strip.unit) return null;
          const symbol = rollerCanvas(image, { ...strip, glyphs: [strip.unit[i]] });
          const { data } = await worker.recognize(symbol);
          if (data.text.trim() !== label[i]) return null;
          if (data.confidence >= 80) break;
          if (strip === strips[1]) return null;
        }
      }
      textLines.push({ text: label, height: 0, display: "" });
    }

    // A unit printed below the window is often skipped in sparse-text mode.
    // Read the plate as a block, using this pass for unit evidence only.
    if (!textLines.some((line) => meterUnits(line.text).length)) {
      await worker.setParameters({ tessedit_pageseg_mode: PSM.SINGLE_BLOCK });
      signal.throwIfAborted();
      const { data } = await worker.recognize(file);
      let units = meterUnits(data.text);
      if (!units.length && Math.max(canvas.width, canvas.height) <= 800) {
        // Small screenshots can lose the separately printed unit. Enlarge
        // the whole plate (max. 1600 px) so other units stay visible too.
        signal.throwIfAborted();
        const zoom = document.createElement("canvas");
        const scale = Math.min(3, Math.floor(1600 / Math.max(canvas.width, canvas.height)));
        zoom.width = canvas.width * scale;
        zoom.height = canvas.height * scale;
        zoom.getContext("2d")!.drawImage(canvas, 0, 0, zoom.width, zoom.height);
        const enlarged = await worker.recognize(zoom);
        const text = enlarged.data.text;
        if (/^\s*(?:kwh|m[3³])\s*$/im.test(text)) units = meterUnits(text);
      }
      if (!units.length) return null;
      textLines.push({ text: units.join(" "), height: 0, display: "" });
    }

    await worker.setParameters({
      tessedit_pageseg_mode: PSM.SINGLE_WORD,
      tessedit_char_whitelist: "0123456789",
    });
    const readStrip = async (index: 0 | 1, compact = false) => {
      signal.throwIfAborted();
      const { data } = await worker.recognize(rollerCanvas(image, strips[index], compact));
      return { text: data.text, confidence: data.confidence };
    };
    const scans = [await readStrip(0), await readStrip(1, !!register.unit)];
    const retry = register.unit ? null : extraDigitPass(register, scans);
    if (retry !== null) scans[retry] = await readStrip(retry, true);
    const value = rollerValue(register, scans);
    if (!value) return null;
    const evidence = textLines.filter((_, i) => {
      const line = lines[i];
      return !line || !isPartialRollerLine(register, value, line);
    });
    return meterSuggestion(evidence, type, value);
  } finally {
    signal.removeEventListener("abort", terminate);
    terminate();
  }
}
