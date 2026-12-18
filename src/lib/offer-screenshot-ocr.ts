import { PSM, type Line } from "tesseract.js";
import { createLocalOcrWorker } from "./local-ocr-worker";
import { parseOfferScreenshot } from "./offer-screenshot";

// Sparse-text recognition can separate the label on the left from the price
// on the right. Reassemble fragments on the same visual row before parsing.
function rows(lines: Line[]) {
  const mid = (line: Line) => (line.bbox.y0 + line.bbox.y1) / 2;
  const height = (line: Line) => line.bbox.y1 - line.bbox.y0;
  const groups: Line[][] = [];
  for (const line of lines.sort((a, b) => mid(a) - mid(b))) {
    const group = groups.at(-1),
      anchor = group?.[0];
    if (
      group &&
      anchor &&
      Math.abs(mid(line) - mid(anchor)) <= Math.min(height(anchor), height(line)) * 0.6
    )
      group.push(line);
    else groups.push([line]);
  }
  return groups
    .map((group) =>
      group
        .sort((a, b) => a.bbox.x0 - b.bbox.x0)
        .map((l) => l.text.trim())
        .join(" "),
    )
    .join("\n");
}

export async function scanOfferScreenshot(file: File, signal: AbortSignal) {
  signal.throwIfAborted();
  const url = URL.createObjectURL(file);
  const canvas = document.createElement("canvas");
  try {
    const image = new Image();
    image.src = url;
    await image.decode();
    signal.throwIfAborted();
    const w = image.naturalWidth,
      h = image.naturalHeight;
    const scale = Math.min(2, 2400 / w, 4200 / h, Math.sqrt(6_000_000 / (w * h)));
    canvas.width = Math.max(1, Math.round(w * scale));
    canvas.height = Math.max(1, Math.round(h * scale));
    const ctx = canvas.getContext("2d")!;
    ctx.fillStyle = "#fff";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
  } finally {
    URL.revokeObjectURL(url);
  }
  const worker = await createLocalOcrWorker();
  const terminate = () => void worker.terminate();
  try {
    signal.throwIfAborted();
    signal.addEventListener("abort", terminate, { once: true });
    await worker.setParameters({ tessedit_pageseg_mode: PSM.SPARSE_TEXT });
    const { data } = await worker.recognize(canvas, {}, { text: true, blocks: true });
    signal.throwIfAborted();
    const lines = data.blocks?.flatMap((b) => b.paragraphs.flatMap((p) => p.lines)) ?? [];
    return parseOfferScreenshot(lines.length ? rows(lines) : data.text);
  } finally {
    signal.removeEventListener("abort", terminate);
    terminate();
  }
}
