import { useEffect, useState } from "react";
import { savingsDay } from "@/lib/savings";

function today() {
  return savingsDay(new Date());
}

export function useBerlinDay() {
  const [day, setDay] = useState(today);
  useEffect(() => {
    // Berlin midnight always falls on a full minute. Align the existing
    // refresh to the clock so a late mount cannot extend the prior month.
    let timer: number;
    const update = () => {
      window.clearTimeout(timer);
      setDay(today());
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
  }, []);
  return day;
}

export function useHistoryMonth() {
  return useBerlinDay().slice(0, 7);
}
