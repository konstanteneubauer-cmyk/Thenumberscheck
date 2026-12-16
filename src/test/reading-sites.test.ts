import { expect, it, vi } from "vitest";
import { loadReadingSites } from "@/lib/company-readings";

const store = vi.hoisted(() => ({ overlap: false }));
vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    from(table: string) {
      const rows = Array.from({ length: 1001 }, (_, index) => ({
        id: table + index,
        name: "Gleich",
      }));
      return {
        select() {
          return this;
        },
        eq() {
          return this;
        },
        order() {
          return this;
        },
        range(start: number, end: number) {
          const offset = store.overlap && start ? start - 1 : start;
          return Promise.resolve({ data: rows.slice(offset, end + 1), error: null });
        },
        then(done: (data: unknown) => void) {
          done({ data: rows.slice(0, 1000), error: null });
        },
      };
    },
  },
}));

it("keeps all sites and active articles selectable beyond the response limit", async () => {
  const { branches, materials } = await loadReadingSites("co");
  expect(branches).toHaveLength(1001);
  expect(materials.at(-1)?.id).toBe("materials1000");
});

it("fails visibly instead of assigning overlapping pages to a draft", async () => {
  store.overlap = true;
  try {
    await expect(loadReadingSites("co")).rejects.toThrow("zwischenzeitlich");
  } finally {
    store.overlap = false;
  }
});
