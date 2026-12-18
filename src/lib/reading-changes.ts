import { supabase } from "@/integrations/supabase/client";

// Signals are hints only. Never transfer readings, branch/user IDs or query results.
// Every receiving view re-fetches its own authorized data through the current session.
const channelName = "tnc-reading-changes";
const event = "refresh";
type Listener = () => void;
type Relay = {
  topic: string;
  channel: ReturnType<typeof supabase.channel>;
  listeners: Set<Listener>;
  uses: number;
  subscribed: boolean;
};
const relays = new Map<string, Relay>();
const closing = new Map<string, Promise<unknown>>();

async function relayFor(companyId: string): Promise<Relay | undefined> {
  if (
    !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(companyId) ||
    !globalThis.crypto?.subtle
  )
    return;
  // One opaque topic per company. The topic is not an authorization mechanism.
  // Never use a shared public fallback when Web Crypto is unavailable.
  const key = new TextEncoder().encode(channelName + ":" + companyId.toLowerCase());
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", key));
  const topic = Array.from(digest, (byte) => byte.toString(16).padStart(2, "0")).join("");
  // supabase.channel reuses existing channels, including ones still unsubscribing.
  await closing.get(topic);
  let relay = relays.get(topic);
  if (!relay) {
    relay = {
      topic,
      channel: supabase.channel(topic),
      listeners: new Set(),
      uses: 0,
      subscribed: false,
    };
    relays.set(topic, relay);
  }
  relay.uses++;
  return relay;
}

function release(relay: Relay) {
  const { topic, channel } = relay;
  if (--relay.uses) return;
  relays.delete(topic);
  closing.set(
    topic,
    supabase
      .removeChannel(channel)
      .catch(() => {})
      .finally(() => closing.delete(topic)),
  );
}

// Send only after the server confirmed a save, correction or deletion. A transport
// failure must never change the outcome of that write or cause it to be repeated.
export function notifyReadingDevices(companyId: string) {
  void relayFor(companyId)
    .then(async (relay) => {
      if (!relay) return;
      try {
        await relay.channel.httpSend(event, {}, { timeout: 3000 });
      } finally {
        release(relay);
      }
    })
    .catch(() => {
      /* Periodic refresh remains active. */
    });
}

export function notifyReadingChange() {
  if (typeof window !== "undefined") window.dispatchEvent(new Event(channelName));
  if (typeof BroadcastChannel === "undefined") return;
  try {
    const channel = new BroadcastChannel(channelName);
    channel.postMessage("saved");
    channel.close();
  } catch {
    // Background refresh still works if browser policy disables channels.
  }
}

export function listenForReadingChanges(refresh: Listener, companyId: string, onReady?: Listener) {
  window.addEventListener(channelName, refresh);
  let local: BroadcastChannel | undefined;
  try {
    local = new BroadcastChannel(channelName);
    local.onmessage = (message) => {
      if (message.data === "saved") refresh();
    };
  } catch {
    // A restricted browser can still receive in-page and cross-device hints.
  }

  let active = true;
  let subscription: Relay | undefined;
  void relayFor(companyId)
    .then((relay) => {
      if (!relay) return;
      if (!active) return release(relay);
      subscription = relay;
      relay.listeners.add(refresh);
      if (relay.subscribed) return;
      relay.subscribed = true;
      let reconnecting = false;
      relay.channel
        .on("broadcast", { event }, () => {
          for (const listener of relay.listeners) listener();
        })
        .subscribe((status) => {
          // A save between loading the workspace and joining the channel
          // would otherwise be missed until the next background check.
          if (status === "SUBSCRIBED" && !reconnecting && active) onReady?.();
          if (status === "SUBSCRIBED" && reconnecting) {
            for (const listener of relay.listeners) listener();
          }
          reconnecting = true;
        });
    })
    .catch(() => {
      /* Periodic refresh remains active. */
    });
  return () => {
    active = false;
    window.removeEventListener(channelName, refresh);
    local?.close();
    if (subscription) {
      subscription.listeners.delete(refresh);
      release(subscription);
    }
  };
}
