import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { JobMonthPicker } from "@/components/jobs/job-month-picker";
import { firstHistoryMonth } from "@/lib/history-window";

afterEach(cleanup);

it("opens the previous year and allows exactly the retained history across New Year", () => {
  const change = vi.fn();
  render(<JobMonthPicker month="2027-01" first={firstHistoryMonth("2027-01")} onChange={change} />);
  fireEvent.click(screen.getByRole("button", { name: /Einsatzmonat auswählen/ }));
  fireEvent.click(screen.getByRole("button", { name: "Vorheriges Jahr · 2026" }));
  expect(screen.getByRole("button", { name: "September 2026" })).toBeEnabled();
  fireEvent.click(screen.getByRole("button", { name: "Vorheriges Jahr · 2025" }));
  expect(screen.getByRole("button", { name: "Vorheriges Jahr · 2024" })).toBeDisabled();
  expect(screen.getByRole("button", { name: "November 2025" })).toBeDisabled();
  fireEvent.click(screen.getByRole("button", { name: "Dezember 2025" }));
  expect(change).toHaveBeenCalledWith("2025-12");
  expect(screen.queryByRole("dialog")).toBeNull();
});

it("uses the current selection on reopen and accepts future planning years", () => {
  const change = vi.fn();
  const view = render(<JobMonthPicker month="2026-09" first="2025-12" onChange={change} />);
  const open = () =>
    fireEvent.click(screen.getByRole("button", { name: /Einsatzmonat auswählen/ }));
  open();
  fireEvent.change(screen.getByRole("spinbutton", { name: "Jahr" }), { target: { value: "25" } });
  expect(screen.getByRole("button", { name: "Januar 25" })).toBeDisabled();
  fireEvent.change(screen.getByRole("spinbutton", { name: "Jahr" }), { target: { value: "2030" } });
  fireEvent.click(screen.getByRole("button", { name: "Juli 2030" }));
  expect(change).toHaveBeenCalledWith("2030-07");
  view.rerender(<JobMonthPicker month="2030-07" first="2026-01" onChange={change} />);
  open();
  expect(screen.getByRole("button", { name: "Juli 2030" })).toHaveAttribute("aria-pressed", "true");
  fireEvent.change(screen.getByRole("spinbutton", { name: "Jahr" }), { target: { value: "2025" } });
  expect(screen.getByRole("button", { name: "Dezember 2025" })).toBeDisabled();
});
