import { webcrypto } from "node:crypto";
import { afterEach, expect, it, vi } from "vitest";
import { nextReadingId } from "@/lib/live-reading";

afterEach(() => { vi.unstubAllGlobals(); });

it("reserves one insert per observed state, independently for each location and material", async () => {
  vi.stubGlobal("crypto", webcrypto);
  const write = () => nextReadingId("Innenstadt", "strom", null, "previous");
  const [andy, dirk] = await Promise.all([write(), write()]);
  expect(andy).toEqual(dirk);
  expect(await nextReadingId("Innenstadt", "strom", null, andy)).not.toEqual(andy);
  expect(await nextReadingId("Nord", "strom", null, "previous")).not.toEqual(andy);
  expect(await nextReadingId("Innenstadt", "betriebsmittel", "soap", null))
    .not.toEqual(await nextReadingId("Innenstadt", "betriebsmittel", "paper", null));
});
