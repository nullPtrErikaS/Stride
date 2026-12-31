"use client";

import { useEffect, useState } from "react";

/**
 * Whether the viewport matches `query`: null until known (server render, first paint, or no
 * matchMedia), then true or false, following changes.
 */
export function useMedia(query: string): boolean | null {
  const [matches, setMatches] = useState<boolean | null>(null);
  useEffect(() => {
    if (typeof window.matchMedia !== "function") return;
    const media = window.matchMedia(query);
    const update = () => setMatches(media.matches);
    update();
    media.addEventListener("change", update);
    return () => media.removeEventListener("change", update);
  }, [query]);
  return matches;
}
