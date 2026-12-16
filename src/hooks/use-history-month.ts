import { useEffect, useState } from "react";
import { savingsDay } from "@/lib/savings";

function today() {
  return savingsDay(new Date());
}

export function useBerlinDay() {
  const [day, setDay] = useState(today);
  useEffect(() => {
    const update = () => setDay(today());
    const timer = window.setInterval(update, 15_000);
    document.addEventListener("visibilitychange", update);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", update);
    };
  }, []);
  return day;
}

export function useHistoryMonth() {
  return useBerlinDay().slice(0, 7);
}
