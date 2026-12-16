// Mechanical registers with a red fractional section, or black digits on
// light rollers followed by a raised cubic-metre unit.
type Pixels = Pick<ImageData, "data" | "width" | "height">;
type Glyph = { left: number; top: number; width: number; height: number; x: number; y: number };
type Strip = { glyphs: Glyph[]; places: number; threshold: number; unit?: [Glyph, Glyph] };
type RollerScan = { text: string; confidence: number };
const minConfidence = 65;

// Find connected shapes. The green channel suppresses the red frame
// which otherwise looks like an extra digit to a general-purpose OCR engine.
function glyphsAt(
  image: Pixels,
  threshold: number,
  queue: Uint32Array,
  mask: Uint8Array,
  dark = false,
) {
  const { width, height, data } = image;
  for (let i = 0; i < mask.length; i++) {
    const green = data[4 * i + 1]!;
    mask[i] = Number(dark ? green < threshold : green > threshold);
  }
  const glyphs: Glyph[] = [];
  for (let start = 0; start < mask.length; start++) {
    if (!mask[start]) continue;
    let left = width,
      right = 0,
      top = height,
      bottom = 0;
    queue[0] = start;
    mask[start] = 0;
    let end = 1;
    for (let i = 0; i < end; i++) {
      const index = queue[i]!;
      const x = index % width,
        y = Math.floor(index / width);
      left = Math.min(left, x);
      right = Math.max(right, x);
      top = Math.min(top, y);
      bottom = Math.max(bottom, y);
      for (let row = Math.max(y - 1, 0); row <= Math.min(y + 1, height - 1); row++) {
        for (let col = Math.max(x - 1, 0); col <= Math.min(x + 1, width - 1); col++) {
          const next = row * width + col;
          if (!mask[next]) continue;
          mask[next] = 0;
          queue[end++] = next;
        }
      }
    }
    const w = right - left + 1,
      h = bottom - top + 1;
    // Include the wider m and its smaller exponent on light water meters.
    if (h < (dark ? 8 : 12) || w < h * 0.15 || w > h * (dark ? 1.8 : 0.95) || end < w * h * 0.13)
      continue;
    glyphs.push({ left, top, width: w, height: h, x: (left + right) / 2, y: (top + bottom) / 2 });
    if (glyphs.length > 500) return []; // Skip very noisy images.
  }
  return glyphs.sort((a, b) => a.x - b.x);
}

function redFraction(image: Pixels, glyph: Glyph, pitch: number) {
  const dx = Math.round(pitch * 0.45),
    dy = Math.round(glyph.height * 0.6);
  const x = Math.round(glyph.x),
    y = Math.round(glyph.y);
  if (x < dx || y < dy || x + dx > image.width || y + dy > image.height) return NaN;
  let red = 0;
  for (let row = y - dy; row < y + dy; row++) {
    for (let col = x - dx; col < x + dx; col++) {
      const i = (row * image.width + col) * 4;
      const r = image.data[i]!;
      if (r > image.data[i + 1]! + 30 && r > image.data[i + 2]! + 20) red++;
    }
  }
  return red / (4 * dx * dy);
}

// A damaged or hidden leading digit must not turn a suffix of the reading
// into a plausible lower value. Require visible light plate on both sides.
function plateVisible(image: Pixels, edge: Glyph, step: number, threshold: number) {
  const x = Math.round(edge.x + step * 0.86);
  const radius = Math.round(Math.abs(step) * 0.19);
  if (x - radius < 0 || x + radius >= image.width) return false;
  let light = 0;
  for (let y = edge.top; y < edge.top + edge.height; y++) {
    for (let col = x - radius; col <= x + radius; col++) {
      if (image.data[4 * (y * image.width + col) + 1]! > threshold) light++;
    }
  }
  return light > (2 * radius + 1) * edge.height * 0.3;
}

function* alignedRows(shapes: Glyph[]) {
  const used = new Set<Glyph>();
  for (const first of shapes) {
    if (used.has(first)) continue;
    const glyphs = [first];
    let last = first;
    for (const shape of shapes) {
      const gap = shape.x - last.x;
      if (gap > first.height * 1.7) break;
      if (
        gap < first.height * 0.55 ||
        Math.abs(shape.y - last.y) > first.height * 0.24 ||
        Math.abs(shape.height - first.height) > first.height * 0.25
      )
        continue;
      glyphs.push(shape);
      used.add(shape);
      last = shape;
    }
    if (glyphs.length < 4 || glyphs.length > 12) continue;
    const pitch = (last.x - first.x) / (glyphs.length - 1);
    if (glyphs.some((g, i) => Math.abs(g.x - first.x - i * pitch) > pitch * 0.26)) continue;
    yield { glyphs, first, last, pitch };
  }
}

function stripsAt(image: Pixels, threshold: number, queue: Uint32Array, mask: Uint8Array) {
  const shapes = glyphsAt(image, threshold, queue, mask);
  const strips: Strip[] = [];
  let otherHeight = 0;
  let incomplete = false;
  for (const { glyphs, first, last, pitch } of alignedRows(shapes)) {
    const colors = glyphs.map((g) => redFraction(image, g, pitch));
    const split = colors.findIndex((f) => f >= 0.24);
    const bounded =
      plateVisible(image, first, -pitch, threshold) && plateVisible(image, last, pitch, threshold);
    if (!bounded || split < 3 || !colors.every((f, i) => (i < split ? f < 0.06 : f >= 0.24))) {
      if (split >= 0) incomplete = true;
      if (bounded || split >= 0) otherHeight = Math.max(otherHeight, first.height);
      continue;
    }
    strips.push({ glyphs, places: glyphs.length - split, threshold });
  }
  // Ignore tiny ticks on a spinning disk. Another row at a comparable scale
  // could be a second tariff register, even if it has no red marking.
  if (!strips.length) return incomplete ? null : [];
  return otherHeight >= strips[0]!.glyphs[0]!.height * 0.55 ? null : strips;
}

// Before closing the gaps between rollers, look for a decimal point/comma
// or red divider there. Ignore dark vertical edges that run through the gap.
function possibleSeparator(image: Pixels, left: Glyph, right: Glyph, threshold: number) {
  const h = Math.min(left.height, right.height);
  const base = Math.round((left.top + left.height + right.top + right.height) / 2);
  let marks = 0;
  for (let x = left.left + left.width; x < right.left; x++) {
    let mid = 0;
    let low = 0;
    for (let y = base - Math.round(h * 0.6); y < base; y++) {
      const i = 4 * (y * image.width + x);
      const green = image.data[i + 1]!;
      if (image.data[i]! > green + 45 && image.data[i]! > image.data[i + 2]! + 30) return true;
      if (green >= threshold) continue;
      if (y < base - h * 0.3) mid++;
      else low++;
    }
    if (!mid) marks += low;
  }
  return marks >= Math.max(2, h * h * 0.01);
}

// The small pointer dials below this type of register are not decimal
// rollers. Require a separate m and raised character right beside the row.
// Their actual text must still be confirmed by OCR.
function waterStripsAt(image: Pixels, threshold: number, queue: Uint32Array, mask: Uint8Array) {
  const shapes = glyphsAt(image, threshold, queue, mask, true);
  const digits = shapes.filter((g) => g.height >= 12 && g.width <= g.height * 0.95);
  const strips: Strip[] = [];
  for (const { glyphs, first, last, pitch } of alignedRows(digits)) {
    const h = last.height;
    if (glyphs.length < 5 || glyphs.length > 8 || pitch < h * 0.9) continue;
    const m = shapes.find(
      (g) =>
        g.width > g.height &&
        g.height >= h * 0.55 &&
        g.height <= h * 1.35 &&
        g.left > last.left + last.width &&
        g.left - last.x <= pitch * 1.55 &&
        Math.abs(g.y - last.y) < h * 0.7,
    );
    if (!m) continue;
    const exponent = shapes.find(
      (g) =>
        g.left >= m.left + m.width - 1 &&
        g.left - m.left - m.width < h * 0.45 &&
        g.width < g.height * 0.9 &&
        g.height >= m.height * 0.4 &&
        g.height <= m.height * 1.15 &&
        m.y - g.y > m.height * 0.45 &&
        m.y - g.y < m.height * 1.55,
    );
    if (!exponent) continue;
    if (
      !plateVisible(image, first, -pitch, threshold) ||
      !plateVisible(image, last, pitch, threshold) ||
      !glyphs.every((g) => redFraction(image, g, pitch) < 0.04) ||
      glyphs.some((g, i) => i > 0 && possibleSeparator(image, glyphs[i - 1]!, g, threshold))
    )
      return null;
    strips.push({ glyphs, places: 0, threshold, unit: [m, exponent] });
  }
  return strips;
}

// undefined = no matching register. null = ambiguous register(s) or scale.
function matchingRows(
  thresholds: number[],
  locate: (threshold: number) => Strip[] | null,
): [Strip, Strip] | null | undefined {
  let prior: Strip | undefined;
  for (const threshold of thresholds) {
    const rows = locate(threshold);
    if (!rows || rows.length > 1) return null;
    const row = rows[0];
    if (!row) continue;
    if (prior) {
      const previous = prior;
      if (
        previous.places !== row.places ||
        previous.glyphs.length !== row.glyphs.length ||
        row.glyphs.some(
          (g, i) =>
            Math.hypot(g.x - previous.glyphs[i]!.x, g.y - previous.glyphs[i]!.y) > g.height * 0.2,
        )
      )
        return null;
      return [previous, row];
    }
    prior = row;
  }
  return prior ? null : undefined;
}

export function findRollers(image: Pixels, type: "strom" | "wasser" = "strom") {
  const size = image.width * image.height;
  const queue = new Uint32Array(size),
    mask = new Uint8Array(size);
  const rollers = matchingRows([70, 90, 115], (t) => stripsAt(image, t, queue, mask));
  if (rollers !== undefined || type !== "wasser") return rollers;
  return matchingRows([110, 135], (t) => waterStripsAt(image, t, queue, mask));
}

// Align a slightly tilted row and remove the bezel, unit, and rating plate.
export function rollerCanvas(image: Pixels, strip: Strip, compact = false) {
  const { glyphs, threshold } = strip;
  const height = Math.max(...glyphs.map((g) => g.height));
  const dark = !!strip.unit;
  const margin = dark ? Math.round(height * 0.4) : Math.ceil(height / 3);
  // Wide gaps between rollers can split a digit in word recognition. For
  // dark numerals, vary both spacing and contrast between the two passes.
  const gap = Math.round(height * (dark ? (compact ? 0.18 : 0.23) : 0.2));
  const grayscale = dark && (compact || glyphs.length === 1);
  let end = 0;
  const offsets = glyphs.map((g, i) => {
    const x = (dark || compact) && i > 0 ? end + gap : g.left - glyphs[0]!.left;
    end = x + g.width;
    return margin + x;
  });
  const canvas = document.createElement("canvas");
  canvas.width = end + 2 * margin;
  canvas.height = height + 2 * margin;
  const ctx = canvas.getContext("2d")!;
  const output = ctx.createImageData(canvas.width, canvas.height);
  output.data.fill(255);
  for (const [i, g] of glyphs.entries()) {
    const top = margin + Math.round((height - g.height) / 2);
    for (let y = 0; y < g.height; y++) {
      for (let x = 0; x < g.width; x++) {
        const source = (g.top + y) * image.width + g.left + x;
        const green = image.data[4 * source + 1]!;
        const dest = 4 * ((top + y) * canvas.width + offsets[i]! + x);
        // Check a binary reading against one with antialiased edges. Hard
        // thresholding alone can close the gap in a 9 and turn it into an 8.
        if (grayscale) output.data.fill(green * 1.45 - 48, dest, dest + 3);
        else if (dark ? green < threshold : green > threshold) output.data.fill(0, dest, dest + 3);
      }
    }
  }
  ctx.putImageData(output, 0, 0);
  if (!dark || glyphs.length === 1) return canvas;
  const scaled = document.createElement("canvas");
  const target = grayscale ? 24 : 36;
  scaled.width = Math.round((canvas.width * target) / height);
  scaled.height = Math.round((canvas.height * target) / height);
  scaled.getContext("2d")!.drawImage(canvas, 0, 0, scaled.width, scaled.height);
  return scaled;
}

// Retry only a single overlong pass. Never choose between two full readings
// or try to repair an incomplete one by inserting or deleting digits.
export function extraDigitPass(strip: Strip, scans: RollerScan[]): 0 | 1 | null {
  if (scans.length !== 2) return null;
  const count = strip.glyphs.length;
  const extra = scans.findIndex((s) => s.text.trim().length === count + 1);
  if (extra !== 0 && extra !== 1) return null;
  const other = scans[1 - extra]!;
  const digits = other.text.trim();
  const longer = scans[extra]!.text.trim();
  if (digits.length !== count || !/^\d+$/.test(longer) || other.confidence < minConfidence)
    return null;
  // The other digits must already agree in order. Never return an inferred
  // reading here. Only the new OCR pass can confirm the complete value.
  let matched = 0;
  for (const digit of longer) {
    if (digit === digits[matched]) matched++;
  }
  return matched === count ? extra : null;
}

export function rollerValue(strip: Strip, scans: RollerScan[]) {
  const digits = scans[0]?.text.trim() ?? "";
  const required = strip.unit ? 80 : minConfidence;
  if (
    !/^\d+$/.test(digits) ||
    digits.length !== strip.glyphs.length ||
    scans.length !== 2 ||
    !scans.every((s) => s.confidence >= required && s.text.trim() === digits)
  )
    return null;
  if (strip.places === 0) return digits;
  return digits.slice(0, -strip.places) + "," + digits.slice(-strip.places);
}
