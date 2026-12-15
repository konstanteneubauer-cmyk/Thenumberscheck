import { webcrypto } from "node:crypto";
import { afterEach, expect, it, vi } from "vitest";
import { nextReadingId } from "@/lib/live-reading";

afterEach(() => {
  vi.unstubAllGlobals();
});

it("reserves one insert per observed state, independently for each location and material", async () => {
  vi.stubGlobal("crypto", webcrypto);
  const write = () => nextReadingId("Innenstadt", "strom", null, "previous");
  const [andy, dirk] = await Promise.all([write(), write()]);
  // Previously issued IDs must remain stable across app versions.
  expect(andy).toBe("3e34fc8a-d886-8a74-b2dc-f64bf7f055dc");
  expect(andy).toEqual(dirk);
  expect(await nextReadingId("Innenstadt", "strom", null, andy)).not.toEqual(andy);
  expect(await nextReadingId("Nord", "strom", null, "previous")).not.toEqual(andy);
  expect(await nextReadingId("Innenstadt", "betriebsmittel", "soap", null)).not.toEqual(
    await nextReadingId("Innenstadt", "betriebsmittel", "paper", null),
  );
});

it("allocates separate inserts for simultaneous electricity and water at the same site", async () => {
  vi.stubGlobal("crypto", webcrypto);
  const [electricity, water] = await Promise.all([
    nextReadingId("Innenstadt", "strom", null, null),
    nextReadingId("Innenstadt", "wasser", null, null),
  ]);
  expect(electricity).not.toEqual(water);
});
