import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, cleanup } from "@testing-library/react";
import { it, expect, vi, beforeEach, afterEach } from "vitest";
import { fetchOlderReadings } from "@/lib/reader-history";
import { ReaderHistoryPages } from "@/components/reader-history-pages";

const db = vi.hoisted(() => ({
  select: vi.fn().mockReturnThis(),
  eq: vi.fn().mockReturnThis(),
  gte: vi.fn().mockReturnThis(),
  or: vi.fn().mockReturnThis(),
  order: vi.fn().mockReturnThis(),
  limit: vi.fn().mockReturnThis(),
  abortSignal: vi.fn(),
}));
vi.mock("@/integrations/supabase/client", () => ({ supabase: { from: () => db } }));
vi.mock("@/hooks/use-history-month", () => ({ useHistoryMonth: () => "2026-12" }));
const branch = { id: "branch-test", name: "Test", city: null };
const row = (i: number) => ({
  id: "10000000-1000-4000-8000-" + String(i).padStart(12, "0"),
  reading_type: "betriebsmittel" as const,
  recorded_at: "2026-12-15T10:00:00+00:00",
  value: i,
  note: "Notiz " + i,
  unit: "Stück",
  material_name: "Beispiel",
});
const data = (start: number, length: number) =>
  Array.from({ length }, (_, i) => ({
    ...row(i + start),
    branch_id: branch.id,
    materials: { name: "Beispiel" },
  }));
function view(count: number) {
  const workspace = {
    company: { id: "co", name: "Co" },
    branch,
    alias: null,
    must_change_password: false,
    materials: [],
    readings: Array.from({ length: count }, (_, i) => row(i + 1)),
  };
  return render(
    <QueryClientProvider client={new QueryClient()}>
      <ReaderHistoryPages workspace={workspace} userId="user" />
    </QueryClientProvider>,
  );
}
beforeEach(() => vi.clearAllMocks());
afterEach(cleanup);
it("does not fetch an extra page for short histories", () => {
  view(5);
  expect(screen.getByText("Notiz 5")).toBeTruthy();
  expect(db.abortSignal).not.toHaveBeenCalled();
});
it("loads beyond 200, keeping same-time articles at both cursor boundaries", async () => {
  db.abortSignal
    .mockResolvedValueOnce({ data: data(201, 201), error: null })
    .mockResolvedValueOnce({ data: data(401, 2), error: null });
  const { container } = view(200);
  expect(await screen.findByText("Notiz 201")).toBeTruthy();
  expect(db.eq).toHaveBeenCalledWith("branch_id", branch.id);
  expect(db.gte).toHaveBeenCalledWith("recorded_at", "2025-10-31T23:00:00.000Z");
  expect(db.or).toHaveBeenCalledWith(expect.stringContaining("id.gt." + row(200).id));
  expect(db.order).toHaveBeenCalledWith("id", { ascending: true });
  expect(screen.queryByText("Notiz 401")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Ältere Ablesungen laden" }));
  expect(await screen.findByText("Notiz 402")).toBeTruthy();
  expect(db.or).toHaveBeenCalledWith(expect.stringContaining("id.gt." + row(400).id));
  expect(container.querySelectorAll("article").length).toBe(402);
  expect(screen.queryByRole("button", { name: "Ältere Ablesungen laden" })).toBeNull();
});
it("fails closed on a mixed-site result", async () => {
  db.abortSignal.mockResolvedValueOnce({ data: data(201, 1), error: null });
  await expect(
    fetchOlderReadings("another", "2026-12", row(200), new AbortController().signal),
  ).rejects.toThrow("Standortzuordnung");
});

it("updates a corrected reading beyond row 200 when a change is announced", async () => {
  const { notifyReadingChange } = await import("@/lib/reading-changes");
  const values = data(201, 1);
  db.abortSignal
    .mockResolvedValueOnce({ data: values, error: null })
    .mockResolvedValueOnce({ data: [{ ...values[0], note: "Korrektur 201" }], error: null });
  view(200);
  expect(await screen.findByText("Notiz 201")).toBeTruthy();
  notifyReadingChange();
  expect(await screen.findByText("Korrektur 201")).toBeTruthy();
  expect(screen.queryByText("Notiz 201")).toBeNull();
});
