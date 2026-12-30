/**
 * Access-token store backed by localStorage ("stride.token"), with expiry.
 * Safe to import during server rendering: nothing touches `window` until a function is called,
 * and every function treats a missing `window` as "signed out".
 */

export const TOKEN_KEY = "stride.token";

export type StoredToken = { token: string; expiresAt: number };

type Listener = () => void;
const listeners = new Set<Listener>();

function storage(): Storage | null {
  if (typeof window === "undefined") return null;
  try {
    return window.localStorage;
  } catch {
    // Storage can be disabled (privacy modes, sandboxed iframes).
    return null;
  }
}

function parse(raw: string | null): StoredToken | null {
  if (!raw) return null;
  try {
    const value: unknown = JSON.parse(raw);
    if (
      typeof value === "object" &&
      value !== null &&
      typeof (value as StoredToken).token === "string" &&
      typeof (value as StoredToken).expiresAt === "number"
    ) {
      return value as StoredToken;
    }
  } catch {
    // fall through: corrupt entry
  }
  return null;
}

function notify(): void {
  for (const listener of listeners) listener();
}

/** The current token, or null when there is none, it is corrupt, or it has expired (expired ones are removed). */
export function getToken(now: number = Date.now()): string | null {
  const store = storage();
  if (!store) return null;
  const stored = parse(store.getItem(TOKEN_KEY));
  if (!stored || stored.expiresAt <= now) {
    if (store.getItem(TOKEN_KEY) !== null) store.removeItem(TOKEN_KEY);
    return null;
  }
  return stored.token;
}

/** Save a token that the API said lasts `expiresInSeconds`. */
export function setToken(token: string, expiresInSeconds: number, now: number = Date.now()): void {
  const store = storage();
  if (!store) return;
  const value: StoredToken = { token, expiresAt: now + expiresInSeconds * 1000 };
  store.setItem(TOKEN_KEY, JSON.stringify(value));
  notify();
}

export function clearToken(): void {
  const store = storage();
  if (store && store.getItem(TOKEN_KEY) !== null) store.removeItem(TOKEN_KEY);
  notify();
}

/** Subscribe to token changes in this tab and in other tabs. Returns an unsubscribe function. */
export function subscribe(listener: Listener): () => void {
  listeners.add(listener);
  const onStorage = (event: StorageEvent) => {
    if (event.key === null || event.key === TOKEN_KEY) listener();
  };
  if (typeof window !== "undefined") window.addEventListener("storage", onStorage);
  return () => {
    listeners.delete(listener);
    if (typeof window !== "undefined") window.removeEventListener("storage", onStorage);
  };
}

/** Snapshot functions for React's useSyncExternalStore. The server snapshot is always signed out. */
export function getSnapshot(): string | null {
  return getToken();
}

export function getServerSnapshot(): string | null {
  return null;
}
