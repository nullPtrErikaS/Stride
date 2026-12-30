"use client";

import { useEffect, useState } from "react";

/** The current time in ms, refreshed every `everyMs` so relative times ("3m") stay fresh. */
export function useNow(everyMs = 60_000): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), everyMs);
    return () => clearInterval(timer);
  }, [everyMs]);
  return now;
}
