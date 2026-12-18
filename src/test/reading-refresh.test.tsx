import { AdminCompanyContext } from "@/components/admin-company-view";
import { QueryClient, QueryClientProvider, useQuery } from "@tanstack/react-query";
import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { useReadingRefresh } from "@/hooks/use-reading-refresh";
import { notifyReadingChange, notifyReadingDevices } from "@/lib/reading-changes";

const { channel, removeChannel } = vi.hoisted(() => ({
  channel: vi.fn(),
  removeChannel: vi.fn(async () => "ok"),
}));
vi.mock("@/integrations/supabase/client", () => ({ supabase: { channel, removeChannel } }));

const company = "1b392032-90c7-4558-8951-abf94ac53613";
const elsewhere = "d1589c68-8527-4af0-8216-7239866f1be2";

function transport() {
  let signal = () => {};
  let status = (_event: string) => {};
  return {
    on: vi.fn().mockImplementation(function (this: unknown, _kind, _event, handler) {
      signal = handler;
      return this;
    }),
    subscribe: vi.fn((handler) => {
      status = handler;
      handler("SUBSCRIBED");
    }),
    httpSend: vi.fn().mockResolvedValue({ success: true }),
    deliver: () => signal(),
    reconnect: () => status("SUBSCRIBED"),
  };
}

let relay: ReturnType<typeof transport>;
let client: QueryClient;
beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal("BroadcastChannel", undefined);
  // Deterministic digest for the simulated relay only.
  vi.stubGlobal("crypto", {
    subtle: { digest: async (_algorithm: string, key: Uint8Array) => key.slice(-32).buffer },
  });
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  relay = transport();
  channel.mockReturnValue(relay);
});
afterEach(() => {
  cleanup();
  client.clear();
  vi.clearAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});
async function advance(ms: number) {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
}

it("refreshes authorized views for an older correction and coalesces bursts", async () => {
  let amount = 100;
  const reload = vi.fn(async () => amount);
  function Page() {
    useReadingRefresh("u", company);
    const query = useQuery({ queryKey: ["dashboard-priorities", "u", company], queryFn: reload });
    return <p>{query.data}</p>;
  }
  const watched = [
    ["comparison-settings", "u", company],
    ["comparison-readings", "u", company, "2026-09"],
    ["savings-range", "u", company],
    ["site-readings", "u", company],
    ["reader-history", "u", company, "branch"],
    ["transfer-stocks", "u", company],
    ["stock-advice", company],
    ["savings-measures", company],
  ];
  const unrelated = [
    ["dashboard-priorities", "other", company],
    ["comparison-settings", "u", elsewhere],
    ["stock-advice", elsewhere],
    ["reader-history", "other", company],
  ];
  for (const key of [...watched, ...unrelated]) client.setQueryData(key, "old");
  const page = render(
    <QueryClientProvider client={client}>
      <Page />
    </QueryClientProvider>,
  );
  await advance(20);
  expect(screen.getByText("100")).toBeVisible();
  expect(relay.on).toHaveBeenCalledWith("broadcast", { event: "refresh" }, expect.any(Function));
  amount = 104;
  for (let i = 0; i < 10; i++) relay.deliver();
  await advance(200);
  expect(screen.getByText("104")).toBeVisible();
  expect(reload).toHaveBeenCalledTimes(2);
  for (const key of watched) expect(client.getQueryState(key)?.isInvalidated).toBe(true);
  for (const key of unrelated) expect(client.getQueryState(key)?.isInvalidated).toBe(false);

  amount = 115;
  relay.deliver();
  await advance(900);
  expect(reload).toHaveBeenCalledTimes(2);
  await advance(600);
  expect(screen.getByText("115")).toBeVisible();
  amount = 200;
  relay.reconnect();
  await advance(1800);
  expect(screen.getByText("200")).toBeVisible();
  page.unmount();
  relay.deliver();
  await advance(2000);
  expect(removeChannel).toHaveBeenCalledTimes(1);
  expect(reload).toHaveBeenCalledTimes(4);
});

it("does not lose a local signal during an initial request when BroadcastChannel is blocked", async () => {
  let finish: (value: string) => void = () => {};
  const initial = new Promise<string>((resolve) => {
    finish = resolve;
  });
  const read = vi.fn().mockReturnValueOnce(initial).mockResolvedValue("new");
  function Page() {
    useReadingRefresh("u", company);
    const query = useQuery({ queryKey: ["comparison-settings", "u", company], queryFn: read });
    return <p>{query.data}</p>;
  }
  render(
    <QueryClientProvider client={client}>
      <Page />
    </QueryClientProvider>,
  );
  await advance(10);
  notifyReadingChange();
  await advance(150);
  finish("old");
  await advance(50);
  expect(screen.getByText("new")).toBeVisible();
  expect(read).toHaveBeenCalledTimes(2);
});

it("sends an empty hint scoped by an opaque topic and tolerates a transport outage", async () => {
  relay.httpSend.mockRejectedValueOnce(new Error("offline"));
  notifyReadingDevices(company);
  await advance(10);
  notifyReadingDevices(elsewhere);
  await advance(10);
  expect(channel).toHaveBeenCalledTimes(2);
  const topics = channel.mock.calls.map(([topic]) => topic);
  expect(topics[0]).not.toEqual(topics[1]);
  for (const topic of topics) expect(topic).toMatch(/^[a-f0-9]{64}$/);
  expect(relay.httpSend).toHaveBeenCalledTimes(2);
  expect(relay.httpSend).toHaveBeenCalledWith("refresh", {}, { timeout: 3000 });
  expect(removeChannel).toHaveBeenCalledTimes(2);
});

it("retains a subscribed relay while a write is in flight and releases it after both finish", async () => {
  let finish: () => void = () => {};
  relay.httpSend.mockReturnValueOnce(
    new Promise<void>((resolve) => {
      finish = resolve;
    }),
  );
  function Page() {
    useReadingRefresh("u", company);
    return null;
  }
  const page = render(
    <QueryClientProvider client={client}>
      <Page />
    </QueryClientProvider>,
  );
  await advance(20);
  notifyReadingDevices(company);
  await advance(20);
  page.unmount();
  expect(removeChannel).not.toHaveBeenCalled();
  expect(channel).toHaveBeenCalledTimes(1);
  finish();
  await advance(20);
  expect(removeChannel).toHaveBeenCalledTimes(1);
});

it("keeps all admin tabs in sync with one scoped subscription, including the initial join gap", async () => {
  const view = { companyId: company, userId: "admin", companyName: "Test", path: "/team" };
  const loadTeam = vi.fn(async () => "team");
  const loadWorkspace = vi.fn(async () => "workspace");
  function Child() {
    useReadingRefresh("admin", company);
    useQuery({ queryKey: ["tnc-admin-team", "admin", company], queryFn: loadTeam });
    return null;
  }
  function Workspace() {
    useReadingRefresh("admin", company, true);
    useQuery({ queryKey: ["tnc-admin-company", company], queryFn: loadWorkspace });
    return <Child />;
  }
  const watched = [
    ["reading-sites", "admin", company],
    ["comparison-settings", "admin", company],
    ["comparison-readings", "admin", company],
    ["savings-range", "admin", company],
    ["savings-measures", company, "2026-12", "admin"],
    ["site-readings", "admin", company],
    ["transfer-stocks", "admin", company],
    ["stock-advice", company],
    ["dashboard-priorities", "admin", company],
  ];
  const unrelated = [
    ["tnc-admin-company", elsewhere],
    ["tnc-admin-team", "other", company],
    ["tnc-admin-team", "admin", elsewhere],
    ["savings-measures", company, "2026-12", "other"],
    ["reading-sites", "admin", elsewhere],
  ];
  render(
    <QueryClientProvider client={client}>
      <AdminCompanyContext.Provider value={view}>
        <Workspace />
      </AdminCompanyContext.Provider>
    </QueryClientProvider>,
  );
  await advance(700);
  expect(loadTeam).toHaveBeenCalledTimes(2);
  expect(loadWorkspace).toHaveBeenCalledTimes(2);
  expect(relay.subscribe).toHaveBeenCalledTimes(1);
  for (const key of [...watched, ...unrelated]) client.setQueryData(key, "old");
  for (let i = 0; i < 10; i++) relay.deliver();
  await advance(300);
  expect(loadTeam).toHaveBeenCalledTimes(3);
  expect(loadWorkspace).toHaveBeenCalledTimes(3);
  for (const key of watched) expect(client.getQueryState(key)?.isInvalidated).toBe(true);
  for (const key of unrelated) expect(client.getQueryState(key)?.isInvalidated).toBe(false);
  window.dispatchEvent(new Event("online"));
  await advance(700);
  expect(loadTeam).toHaveBeenCalledTimes(4);
  expect(loadWorkspace).toHaveBeenCalledTimes(4);
  expect(relay.httpSend).not.toHaveBeenCalled();
});

it("catches up after a hidden admin tab resumes and drops queued signals from the previous company", async () => {
  const hidden = vi.spyOn(document, "hidden", "get").mockReturnValue(false);
  const loadFirst = vi.fn(async () => "first");
  const loadNext = vi.fn(async () => "next");
  function Page({ id }: { id: string }) {
    useReadingRefresh("admin", id, true);
    useQuery({
      queryKey: ["tnc-admin-company", id],
      queryFn: id === company ? loadFirst : loadNext,
    });
    return null;
  }
  function app(id: string) {
    const view = { companyId: id, userId: "admin", companyName: "Test", path: "/team" };
    return (
      <QueryClientProvider client={client}>
        <AdminCompanyContext.Provider value={view}>
          <Page id={id} />
        </AdminCompanyContext.Provider>
      </QueryClientProvider>
    );
  }
  try {
    const page = render(app(company));
    await advance(750);
    expect(loadFirst).toHaveBeenCalledTimes(2);
    hidden.mockReturnValue(true);
    relay.deliver();
    await advance(750);
    expect(loadFirst).toHaveBeenCalledTimes(2);
    hidden.mockReturnValue(false);
    document.dispatchEvent(new Event("visibilitychange"));
    await advance(150);
    expect(loadFirst).toHaveBeenCalledTimes(3);

    const otherRelay = transport();
    channel.mockReturnValue(otherRelay);
    relay.deliver();
    page.rerender(app(elsewhere));
    await advance(750);
    expect(loadNext).toHaveBeenCalledTimes(2);
    relay.deliver();
    await advance(750);
    expect(loadFirst).toHaveBeenCalledTimes(3);
    expect(loadNext).toHaveBeenCalledTimes(2);
    otherRelay.deliver();
    await advance(150);
    expect(loadNext).toHaveBeenCalledTimes(3);
  } finally {
    hidden.mockRestore();
  }
});
