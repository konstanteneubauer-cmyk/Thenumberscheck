import { afterEach, expect, it, vi } from "vitest";
import { cleanup, render, screen, fireEvent, waitFor } from "@testing-library/react";
import { OrderActions } from "@/components/jobs/order-actions";
import { overviewRows } from "@/lib/job-orders";
import type { Job, OrderSchedule } from "@/lib/jobs";

afterEach(cleanup);
const plan = {
  revenue: 1000,
  expenses: [],
  labor: [{ employeeId: "agnes", name: "Agnes", hours: 2, rate: 21.67 }],
};
const schedule: OrderSchedule = {
  id: "period",
  orderId: "contract",
  version: 2,
  start: "2027-01-02",
  end: null,
  weekMask: 7,
  site: "Praxis",
  task: "Reinigung",
  plan,
};
const days = [4, 5, 11, 12, 13, 18, 19, 20, 25, 26, 27];
const jobs: Job[] = days.map((d, i) => ({
  id: "j" + i,
  date: "2027-01-" + String(d).padStart(2, "0"),
  site: "Praxis",
  task: "Reinigung",
  series: { ...schedule, id: i < 3 ? "period" : "later" },
  plan: { ...plan, revenue: i === 0 ? 1000 : 0 },
  actual: null,
  version: 1,
}));
it("shows one January row per order including all versions, and one row per visit in the daily view", () => {
  expect(overviewRows(jobs, false)).toMatchObject([
    {
      id: "contract",
      hours: 22,
      revenue: 1000,
      cost: 476.74,
      contribution: 523.26,
      perHour: 23.78,
    },
  ]);
  expect(overviewRows(jobs, true)).toHaveLength(11);
  const extra = { ...jobs[0]!, id: "extra", series: { ...schedule, orderId: "another-order" } };
  expect(overviewRows([...jobs, extra], false)).toHaveLength(2);
  const changed = { ...jobs[0]!, actual: { ...plan, labor: [{ ...plan.labor[0]!, hours: 3 }] } };
  expect(overviewRows([changed, ...jobs.slice(1)], false)[0]).toMatchObject({
    hours: 23,
    cost: 498.41,
    contribution: 501.59,
  });
});
it("offers an effective date independent of the weekday and disallows retroactive changes", async () => {
  const stop = vi.fn(async () => {}),
    edit = vi.fn();
  const next = { ...schedule, id: "march", start: "2027-03-01", weekMask: 127 };
  render(
    <OrderActions
      schedules={[{ ...schedule, end: "2027-02-28" }, next]}
      today="2027-01-12"
      month="2027-01"
      busy={false}
      onEdit={edit}
      onStop={stop}
    />,
  );
  fireEvent.click(screen.getByText("Auftrag bearbeiten"));
  fireEvent.change(screen.getByLabelText("Änderung gültig ab"), {
    target: { value: "2027-01-11" },
  });
  expect(screen.getByText("Weiter")).toBeDisabled();
  fireEvent.change(screen.getByLabelText("Änderung gültig ab"), {
    target: { value: "2027-01-15" },
  });
  fireEvent.click(screen.getByText("Weiter"));
  expect(edit).toHaveBeenCalledWith(expect.objectContaining({ id: "period" }), "2027-01-15");
  fireEvent.click(screen.getByText("Abbrechen"));
  fireEvent.click(screen.getByText("Auftrag beenden"));
  fireEvent.change(screen.getByLabelText("Keine Einsätze mehr ab"), {
    target: { value: "2027-04-01" },
  });
  fireEvent.click(screen.getByText("Auftragsende speichern"));
  await waitFor(() => expect(stop).toHaveBeenCalledWith(next, "2027-04-01"));
});
