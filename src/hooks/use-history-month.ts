import { useEffect, useState } from "react";
import { savingsDay } from "@/lib/savings";

function today() {
  return savingsDay(new Date());
}

function useClock<T>(read: () => T) {
  const [value, setValue] = useState(read);
  useEffect(() => {
    // Berlin midnight always falls on a full minute. Align the existing
    // refresh to the clock so a late mount cannot extend the prior month.
    let timer: number;
    const update = () => {
      window.clearTimeout(timer);
      setValue(read());
      timer = window.setTimeout(update, 15_000 - (Date.now() % 15_000));
    };
    update();
    window.addEventListener("focus", update);
    document.addEventListener("visibilitychange", update);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener("focus", update);
      document.removeEventListener("visibilitychange", update);
    };
  }, [read]);
  return value;
}

export function useBerlinDay() {
  return useClock(today);
}

// The same aligned timer also refreshes live inventory within a Berlin day.
export function useStockClock() {
  return useClock(Date.now);
}

export function useHistoryMonth() {
  return useBerlinDay().slice(0, 7);
}
