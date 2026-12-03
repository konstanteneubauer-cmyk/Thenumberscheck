// Only a refresh signal crosses tabs. All reading data is fetched with the current session.
const channelName = "tnc-reading-changes";

export function notifyReadingChange() {
  if (typeof BroadcastChannel === "undefined") return;
  try {
    const channel = new BroadcastChannel(channelName);
    channel.postMessage("saved");
    channel.close();
  } catch {
    // Background refresh still works if browser policy disables channels.
  }
}

export function listenForReadingChanges(refresh: () => void) {
  if (typeof BroadcastChannel === "undefined") return;
  try {
    const channel = new BroadcastChannel(channelName);
    channel.onmessage = (event) => {
      if (event.data === "saved") refresh();
    };
    return () => channel.close();
  } catch {
    return;
  }
}
