import { toast } from "sonner";

let lastNotice: string | number | undefined;

// A failed retry must not leave the previous success visible.
export function clearSaveNotice() {
  if (lastNotice !== undefined) toast.dismiss(lastNotice);
  lastNotice = undefined;
}

export function showSaved() {
  clearSaveNotice();
  lastNotice = toast.success("Gespeichert", {
    duration: 2000,
    style: {
      width: "fit-content",
      padding: "0.55rem 1rem",
      borderColor: "var(--gold)",
      color: "var(--foreground)",
      background: "var(--card)",
      fontFamily: "inherit",
      fontSize: "0.95rem",
      pointerEvents: "none",
    },
  });
}
