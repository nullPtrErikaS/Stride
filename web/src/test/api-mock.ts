import { vi } from "vitest";
import type { Post, Streak, UserMe } from "@/lib/api";

export const json = (status: number, body?: unknown) =>
  new Response(body === undefined ? null : JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

type Handler = (init: RequestInit & { url: URL }) => Response | Promise<Response>;

/**
 * Stub fetch with routes keyed "METHOD /path" (query ignored). Each route has a queue of handlers;
 * the last one repeats. Unmatched requests fail the test loudly with a 599.
 */
export function mockApi(routes: Record<string, Handler | Handler[]> = {}) {
  const queues = new Map<string, Handler[]>();
  for (const [key, h] of Object.entries(routes)) queues.set(key, Array.isArray(h) ? [...h] : [h]);
  const fetchMock = vi.fn(async (input: string, init: RequestInit = {}) => {
    const url = new URL(input);
    const key = `${init.method ?? "GET"} ${url.pathname}`;
    const queue = queues.get(key);
    if (!queue || queue.length === 0) return json(599, { detail: `unmocked ${key}` });
    const handler = queue.length > 1 ? queue.shift()! : queue[0]!;
    return handler({ ...init, url });
  });
  vi.stubGlobal("fetch", fetchMock);
  return {
    fetchMock,
    on(key: string, ...handlers: Handler[]) {
      queues.set(key, handlers);
    },
    calls(key: string) {
      return fetchMock.mock.calls.filter(([input, init]) => `${init?.method ?? "GET"} ${new URL(input).pathname}` === key);
    },
  };
}

/** A promise you resolve later, for holding a request open. */
export function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

export const streak = (current = 0, longest = current, alive = current > 0, last_date: string | null = null): Streak => ({
  current, longest, alive, last_date,
});

export function makeUser(extra: Partial<UserMe> = {}): UserMe {
  return {
    id: 1, username: "maya", display_name: "Maya", email: "maya@example.com", tz: "UTC",
    created_at: "2026-12-01T12:00:00Z", streak: streak(), ...extra,
  };
}

let nextId = 100;
export function makePost(extra: Partial<Post> = {}): Post {
  const id = extra.id ?? nextId++;
  return {
    id, text: `Post ${id}`, created_at: "2026-12-30T10:00:00Z", local_date: "2026-12-30", cheer_count: 0, cheered_by_me: false,
    author: { id: 2, username: "sam", display_name: "Sam Lee" }, ...extra,
  };
}

export const SAM = { id: 2, username: "sam", display_name: "Sam Lee" };
export const JO = { id: 3, username: "joan", display_name: "Joan" };
