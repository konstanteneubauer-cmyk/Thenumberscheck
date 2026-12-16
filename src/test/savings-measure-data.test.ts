import { expect, it, vi } from "vitest";
import { loadMeasures } from "@/lib/savings-measure-data";
import { suggestBundles } from "@/lib/savings-measures";

const from = vi.hoisted(() => vi.fn());
vi.mock("@/integrations/supabase/client", () => ({ supabase: { from } }));

const plan = {
  id: "p",
  company_id: "co",
  unit: "Kartons",
  supplier: "Büro",
  article: "Seife",
  branch_id: "west",
  quantity: 2,
  status: "offen",
  window_start: "2026-12-15",
  window_end: "2026-12-20",
  separate_shipping_cost: 10,
  distribution_cost: 2,
};
const quote = {
  company_id: "co",
  unit: "Kartons",
  supplier: "Büro",
  id: "q",
  max_quantity: 8,
  shared_shipping_cost: 7,
};

it.each(["insert", "complete"])(
  "keeps each order once across a concurrent %s at the page boundary",
  async (change) => {
    // West is #500 and East is #501. A change earlier in the sort shifts
    // both offsets while their IDs and the expected 11 € saving stay fixed.
    const earlier = Array.from({ length: 499 }, (_, i) => ({
      ...plan,
      supplier: "Other",
      id: "a" + String(i).padStart(3, "0"),
    }));
    const orders = [...earlier, plan, { ...plan, id: "r", branch_id: "east" }];
    const starts: string[] = [];
    from.mockImplementation((table: string) => {
      const rows =
        table === "order_plans" ? orders : table === "supplier_shipping_quotes" ? [quote] : [];
      let size = 0,
        after = "";
      const request = {
        select: () => request,
        eq: () => request,
        gte: () => request,
        order: (column: string) => {
          expect(column).toBe("id");
          return request;
        },
        limit: (count: number) => {
          size = count;
          return request;
        },
        gt: (column: string, id: string) => {
          expect(column).toBe("id");
          after = id;
          return request;
        },
        then: (resolve: (response: unknown) => void) => {
          const page = rows.filter((row) => row.id > after).slice(0, size);
          if (table === "order_plans") {
            starts.push(after);
            if (starts.length === 1) {
              if (change === "insert") orders.unshift({ ...plan, id: "000", supplier: "Other" });
              else orders.shift();
            }
          }
          resolve({ data: page, error: null });
        },
      };
      return request;
    });
    const result = await loadMeasures("co", "2026-12");
    expect(starts).toEqual(["", "p"]);
    expect(new Set(result.plans.map((row) => row.id)).size).toBe(501);
    expect(result.plans).toHaveLength(501);
    expect(suggestBundles(result.plans, result.quotes)).toEqual([
      expect.objectContaining({ quantity: 4, saving: 11 }),
    ]);
  },
);
