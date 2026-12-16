import { expect, it } from "vitest";
import { findRollers, rollerValue } from "@/lib/meter-rollers";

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
