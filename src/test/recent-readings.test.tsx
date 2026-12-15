import { cleanup, render, within, act } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { notifyReadingChange } from "@/lib/reading-changes";
import { RecentReadings, ReadingChangeListener } from "@/components/recent-readings";

vi.mock("@/lib/reading-changes", () => ({ notifyReadingChange: vi.fn() }));
const read = vi.hoisted(() => vi.fn());
vi.mock("@/lib/live-reading", () => ({ recentReceived: read }));
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

it("shows both arrivals on the next poll for both readers and the company", async () => {
  vi.useFakeTimers();
  const site = { id: "1", name: "Innenstadt" };
  const nord = { id: "2", name: "Nord" };
  read.mockResolvedValue([]);
  const views = [
    render(<RecentReadings branches={[site]} />),
    render(<RecentReadings branches={[site]} />),
    render(<RecentReadings branches={[site, nord]} />),
  ];
  const nordOnly = render(<RecentReadings branches={[nord]} />);
  await act(async () => {});
  const common = { branch_id: site.id, recorded_at: "2026-12-03T08:00:00Z", materials: null };
  const rows = [
    { ...common, id: "a", reading_type: "strom", value: 120, unit: "kWh" },
    { ...common, id: "b", reading_type: "wasser", value: 23, unit: "m³" },
  ];
  read.mockImplementation(async (ids: string[]) =>
    rows.filter((row) => ids.includes(row.branch_id)),
  );
  await act(async () => {
    await vi.advanceTimersByTimeAsync(2000);
  });
  for (const view of views) {
    expect(within(view.container).getByText("120 kWh")).toBeVisible();
    expect(within(view.container).getByText("23 m³")).toBeVisible();
  }
  expect(nordOnly.container).toBeEmptyDOMElement();
});

it("refreshes the home page on a new reading without rendering the recent readings list", async () => {
  vi.useFakeTimers();
  vi.mocked(notifyReadingChange).mockClear();
  read.mockResolvedValue([]);
  const { container } = render(<ReadingChangeListener branches={[{ id: "nord" }]} />);
  await act(async () => {});
  expect(notifyReadingChange).not.toHaveBeenCalled();
  read.mockResolvedValue([
    { id: "a", branch_id: "nord", reading_type: "strom", value: 120, unit: "kWh" },
  ]);
  await act(async () => {
    await vi.advanceTimersByTimeAsync(2000);
  });
  expect(notifyReadingChange).toHaveBeenCalledTimes(1);
  expect(container).toBeEmptyDOMElement();
});
