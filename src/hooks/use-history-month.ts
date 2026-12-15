import { useEffect, useState } from "react";
import { currentHistoryMonth } from "@/lib/history-window";

export function useHistoryMonth() {
  const [month, setMonth] = useState(currentHistoryMonth);
  useEffect(() => {
    const update = () => setMonth(currentHistoryMonth());
    const timer = window.setInterval(update, 15_000);
    document.addEventListener("visibilitychange", update);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", update);
    };
  }, []);
  return month;
}
