import { createWorker, OEM, PSM } from "tesseract.js";
import workerPath from "tesseract.js/dist/worker.min.js?url";
import corePath from "tesseract.js-core/tesseract-core-lstm.wasm.js?url";
import model from "@tesseract.js-data/eng/4.0.0_best_int/eng.traineddata.gz?url";

// Lazy, on-device OCR. Only static TNC assets are fetched. Do not send images
// to an AI gateway or to the application from which the capture UI was adapted.
export async function scanMeter(file: File, signal: AbortSignal) {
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
    return lines.map(({ text, bbox, words }) => ({
      text,
      height: bbox.y1 - bbox.y0,
      display: words
        .filter((w) => w.bbox.y1 - w.bbox.y0 >= (bbox.y1 - bbox.y0) * 0.65)
        .map((w) => w.text)
        .join(" "),
    }));
  } finally {
    signal.removeEventListener("abort", terminate);
    terminate();
  }
}
