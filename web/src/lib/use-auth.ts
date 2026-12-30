"use client";

import { useEffect, useSyncExternalStore } from "react";
import { getServerSnapshot, getSnapshot, subscribe } from "./auth";

const noopSubscribe = () => () => {};

/** The current access token (null when signed out). Always null during server render and hydration. */
export function useToken(): string | null {
  return useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);
}

/** False during server render and hydration, true once running in the browser. */
export function useHydrated(): boolean {
  return useSyncExternalStore(
    noopSubscribe,
    () => true,
    () => false,
  );
}

/**
 * Send signed-in visitors elsewhere (used by /login and /signup). Returns true while redirecting,
 * so the page can render a short status instead of a form.
 */
export function useRedirectIfSignedIn(router: { replace: (href: string) => void }, to = "/feed"): boolean {
  const hydrated = useHydrated();
  const token = useToken();
  const signedIn = hydrated && token !== null;
  useEffect(() => {
    if (signedIn) router.replace(to);
  }, [signedIn, router, to]);
  return signedIn;
}
