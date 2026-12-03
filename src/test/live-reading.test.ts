// @vitest-environment node
import { expect, it } from "vitest";
import { nextReadingId } from "@/lib/live-reading";

it("reserves one insert per observed state, independently for each location and material", async () => {
  const write = () => nextReadingId("Innenstadt", "strom", null, "previous");
  const [andy, dirk] = await Promise.all([write(), write()]);
  expect(andy).toEqual(dirk);
  expect(await nextReadingId("Innenstadt", "strom", null, andy)).not.toEqual(andy);
  expect(await nextReadingId("Nord", "strom", null, "previous")).not.toEqual(andy);
  expect(await nextReadingId("Innenstadt", "betriebsmittel", "soap", null))
    .not.toEqual(await nextReadingId("Innenstadt", "betriebsmittel", "paper", null));
});
