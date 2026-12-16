import { expect, it } from "vitest";
import { extraDigitPass, findRollers, rollerValue } from "@/lib/meter-rollers";

// Synthetic high-contrast shapes. No customer photos or OCR assets in fixtures.
function plate(...rows: string[]) {
  const width = 300,
    height = rows.length * 52;
  const data = new Uint8ClampedArray(width * height * 4).fill(255);
  const rect = (left: number, top: number, w: number, h: number, red: number, green: number) => {
    for (let y = top; y < top + h; y++) {
      for (let x = left; x < left + w; x++) {
        data.set([red, green, green, 255], (y * width + x) * 4);
      }
    }
  };
  rows.forEach((row, i) => {
    [...row].forEach((cell, j) => {
      const x = 25 + j * 28,
        y = 8 + i * 52 + Math.floor(j / 2);
      rect(x, y, 28, 34, cell === "R" ? 140 : 20, 15);
      if (cell !== "_") rect(x + 8, y + 6, 12, 22, 185, 185);
    });
  });
  return { data, width, height };
}
const reading = (text: string, confidence = 90) => ({ text, confidence });

it.each([
  ["BBBBBBR", "4063287", "406328,7"],
  ["BBBBBRRR", "00125203", "00125,203"],
  ["BBBBRR", "900407", "9004,07"],
])("places the decimal only at the color transition of %s", (row, digits, expected) => {
  const strips = findRollers(plate(row))!;
  expect(strips[0].threshold).not.toEqual(strips[1].threshold);
  expect(rollerValue(strips[0], [reading(digits), reading(digits + "\n")])).toBe(expected);
});

it("rejects mixed colors, unmarked numbers and multiple registers", () => {
  expect(findRollers(plate("BBBBBBB"))).toBeFalsy();
  expect(findRollers(plate("BBBRBBR"))).toBeFalsy();
  expect(findRollers(plate("_BBBBBR"))).toBeNull();
  expect(findRollers(plate("BBBBBR_"))).toBeNull();
  expect(findRollers(plate("BBBBBBR", "BBBBBBR"))).toBeNull();
  expect(findRollers(plate("BBBBBBR", "BBBBBBB"))).toBeNull();
});

it("requires a complete and consistent reading on both passes", () => {
  const [strip] = findRollers(plate("BBBBBBR"))!;
  const good = reading("7084452");
  expect(rollerValue(strip, [good, reading("7084453")])).toBeNull();
  expect(rollerValue(strip, [good, reading(good.text, 22)])).toBeNull();
  expect(rollerValue(strip, [good])).toBeNull();
  expect(rollerValue(strip, [reading("70844520"), reading("70844520")])).toBeNull();
  expect(rollerValue(strip, [reading("708445"), reading("708445")])).toBeNull();
});

it("rechecks just one split glyph and still requires two matching confident passes", () => {
  const [strip] = findRollers(plate("BBBBBBR"))!;
  const good = reading("7084452\n");
  const extra = reading("70848452\n");
  expect(extraDigitPass(strip, [good, extra])).toBe(1);
  expect(extraDigitPass(strip, [extra, good])).toBe(0);
  expect(rollerValue(strip, [good, extra])).toBeNull();
  expect(rollerValue(strip, [good, reading("7084452", 64)])).toBeNull();
  expect(rollerValue(strip, [good, reading("7084453")])).toBeNull();
  expect(rollerValue(strip, [good, reading("7084452")])).toBe("708445,2");
});

it("never retries two plausible readings, multiple errors or a missing digit", () => {
  const [strip] = findRollers(plate("BBBBBBR"))!;
  const good = reading("7084452");
  const extra = reading("70848452");
  expect(extraDigitPass(strip, [good, good])).toBeNull();
  expect(extraDigitPass(strip, [good, reading("7084453")])).toBeNull();
  expect(extraDigitPass(strip, [good, reading("708445")])).toBeNull();
  expect(extraDigitPass(strip, [good, reading("70848453")])).toBeNull();
  expect(extraDigitPass(strip, [good, reading("708484522")])).toBeNull();
  expect(extraDigitPass(strip, [extra, extra])).toBeNull();
  expect(extraDigitPass(strip, [extra, reading("7084452", 64)])).toBeNull();
});

function lightRegister(rows = 1, unit = true) {
  const width = 240;
  const height = rows * 76;
  const data = new Uint8ClampedArray(width * height * 4).fill(220);
  const ink = (x: number, y: number, w: number, h: number, red = false) => {
    for (let j = y; j < y + h; j++) {
      for (let i = x; i < x + w; i++) {
        data.set([red ? 200 : 20, 20, 20, 255], (j * width + i) * 4);
      }
    }
  };
  for (let y = 20; y < height; y += 76) {
    for (let i = 0; i < 5; i++) ink(32 + 24 * i, y, 10, 18);
    if (unit) {
      ink(162, y + 6, 21, 16); // m
      ink(186, y - 9, 8, 14); // superscript
    }
    ink(68, y + 30, 15, 15, true); // pointer below the row
  }
  return { data, width, height, ink };
}

it("keeps the complete dark water register as whole cubic metres", () => {
  const image = lightRegister();
  const [first, second] = findRollers(image, "wasser")!;
  expect(first.unit).toHaveLength(2);
  expect(first.threshold).not.toBe(second.threshold);
  expect(rollerValue(first, [reading("00297"), reading("00297")])).toBe("00297");
  expect(rollerValue(first, [reading("14086"), reading("14086")])).toBe("14086");
  expect(rollerValue(first, [reading("00297"), reading("00287")])).toBeNull();
  expect(rollerValue(first, [reading("00297"), reading("00297", 74)])).toBeNull();
  expect(rollerValue(first, [reading("297"), reading("297")])).toBeNull();
  expect(findRollers(image, "strom")).toBeUndefined();
});

it("does not turn a serial number, competing row or a decimal into whole cubic metres", () => {
  expect(findRollers(lightRegister(1, false), "wasser")).toBeUndefined();
  expect(findRollers(lightRegister(2), "wasser")).toBeNull();
  for (const red of [false, true]) {
    const decimal = lightRegister();
    decimal.ink(95, 35, 3, 5, red);
    expect(findRollers(decimal, "wasser")).toBeNull();
  }
  const colored = lightRegister();
  colored.ink(128, 20, 10, 18, true);
  expect(findRollers(colored, "wasser")).toBeNull();
});
