import { createWorker, OEM } from "tesseract.js";
import workerPath from "tesseract.js/dist/worker.min.js?url";
import corePath from "tesseract.js-core/tesseract-core-lstm.wasm.js?url";
import model from "@tesseract.js-data/eng/4.0.0_best_int/eng.traineddata.gz?url";

export function createLocalOcrWorker() {
  return createWorker("eng", OEM.LSTM_ONLY, {
    langPath: new URL(".", new URL(model, window.location.href)).href,
    workerPath,
    corePath,
    workerBlobURL: false,
    cacheMethod: "none",
    errorHandler: () => {
      /* Display a manual-entry hint in the form. */
    },
  });
}
