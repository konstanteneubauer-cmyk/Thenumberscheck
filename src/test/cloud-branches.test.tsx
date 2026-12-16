import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { CompanyBranchesView } from "@/components/cloud-workspace";

const { query } = vi.hoisted(() => ({
  query: {
    from: vi.fn().mockReturnThis(),
    select: vi.fn().mockReturnThis(),
    eq: vi.fn().mockReturnThis(),
    order: vi.fn().mockReturnThis(),
    range: vi.fn(),
  },
}));
vi.mock("@/integrations/supabase/client", () => ({ supabase: query }));

const access = {
  kind: "company_member",
  userId: "reader",
  companyId: "company",
  companyName: "Beispiel",
  role: "filialleiter",
} as const;

const page = Array.from({ length: 500 }, (_, i) => ({ id: String(i), name: "Filiale " + i }));
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  query.range.mockReset();
});

it("zeigt auch die letzte Zuweisung jenseits der ersten 1000 Standorte", async () => {
  query.range
    .mockResolvedValueOnce({ data: page })
    .mockResolvedValueOnce({ data: page.map((row) => ({ ...row, id: "b" + row.id })) })
    .mockResolvedValueOnce({ data: [{ id: "last", name: "West" }] });
  render(<CompanyBranchesView access={access} />);
  expect(await screen.findByText("West", {}, { timeout: 8000 })).toBeVisible();
  expect(screen.getByText("1001 Standorte")).toBeVisible();
  expect(query.range.mock.calls).toEqual([
    [0, 499],
    [500, 999],
    [1000, 1499],
  ]);
  expect(query.eq).toHaveBeenCalledWith("company_id", access.companyId);
  expect(query.order).toHaveBeenLastCalledWith("id");
}, 12000);

it("meldet den Fehler statt einer unvollständigen Standortliste", async () => {
  query.range
    .mockResolvedValueOnce({ data: page })
    .mockResolvedValueOnce({ data: null, error: { message: "offline" } });
  const loaded = vi.fn();
  render(<CompanyBranchesView access={access} onBranchesLoaded={loaded} />);
  expect(await screen.findByRole("alert")).toHaveTextContent(
    "Die Standorte konnten nicht geladen werden.",
  );
  expect(screen.queryByText("Filiale 0")).toBeNull();
  expect(screen.queryByText("0 Standorte")).toBeNull();
  expect(loaded).not.toHaveBeenCalled();
});
