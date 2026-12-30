/**
 * Client for the live feed WebSocket (backend: routers/ws.py, live.py).
 *
 * Protocol: open `<API>/ws`, send `{"type":"auth","token":…}` as the first message (the token never goes
 * in the URL, so it can't land in access logs), wait for `{"type":"ready"}`, then receive
 * `post.created`, `post.deleted` and `cheer.updated`. `{"type":"ping"}` every 25 s keeps proxies from
 * dropping an idle socket. Any auth problem closes with 1008: then the token is cleared (so the app
 * goes to /login) and the client stops. Other unexpected closes reconnect with exponential backoff
 * (1 s, 2 s, 4 s … capped at 30 s, with jitter); the attempt count resets once a socket is ready.
 */
import type { Post } from "./api";
import { clearToken, getToken, subscribe } from "./auth";
import { API_BASE_URL } from "./config";

export type LiveEvent =
  | { type: "post.created"; post: Post }
  | { type: "post.deleted"; post_id: number }
  | { type: "cheer.updated"; post_id: number; cheer_count: number; cheered_by_me?: boolean };

/** connecting: first try; live: ready and receiving; reconnecting: waiting to try again; stopped: done. */
export type LiveStatus = "connecting" | "live" | "reconnecting" | "stopped";

export const POLICY_VIOLATION = 1008;
export const PING_MS = 25_000;
export const BACKOFF_BASE_MS = 1_000;
export const BACKOFF_MAX_MS = 30_000;

/** The minimal WebSocket surface we use, so tests can pass a fake. */
export interface SocketLike {
  readonly readyState: number;
  onopen: ((event: Event) => void) | null;
  onmessage: ((event: MessageEvent) => void) | null;
  onclose: ((event: CloseEvent) => void) | null;
  onerror: ((event: Event) => void) | null;
  send(data: string): void;
  close(code?: number, reason?: string): void;
}
export type SocketFactory = (url: string) => SocketLike;

const OPEN = 1;

/** ws(s)://host/ws for an http(s) API base URL. */
export function liveUrl(base: string = API_BASE_URL): string {
  const trimmed = base.replace(/\/+$/, "");
  const ws = trimmed.replace(/^http(s?):\/\//i, (_, s: string) => `ws${s.toLowerCase()}://`);
  return `${ws}/ws`;
}

/**
 * Delay before reconnect attempt `attempt` (0-based): 1 s · 2^attempt, capped at 30 s, then scaled by
 * a jitter factor in [0.5, 1.5) so many clients don't reconnect in lockstep, and capped again.
 */
export function backoffDelay(attempt: number, random: () => number = Math.random): number {
  const base = Math.min(BACKOFF_MAX_MS, BACKOFF_BASE_MS * 2 ** Math.max(0, attempt));
  return Math.min(BACKOFF_MAX_MS, Math.round(base * (0.5 + random())));
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

/** Every field the UI reads from a post, checked so one malformed event can't crash the feed. */
function isPost(value: unknown): value is Post {
  if (!isObject(value) || !isObject(value.author)) return false;
  const a = value.author;
  return (
    typeof value.id === "number" &&
    typeof value.text === "string" &&
    typeof value.created_at === "string" &&
    !Number.isNaN(Date.parse(value.created_at)) &&
    typeof value.local_date === "string" &&
    typeof value.cheer_count === "number" &&
    typeof value.cheered_by_me === "boolean" &&
    typeof a.id === "number" &&
    typeof a.username === "string" &&
    typeof a.display_name === "string"
  );
}

/** A server message as a LiveEvent, or null for anything else (ready/pong are handled separately). */
export function parseEvent(data: unknown): LiveEvent | null {
  if (!isObject(data)) return null;
  switch (data.type) {
    case "post.created": {
      return isPost(data.post) ? { type: "post.created", post: data.post } : null;
    }
    case "post.deleted":
      return typeof data.post_id === "number" ? { type: "post.deleted", post_id: data.post_id } : null;
    case "cheer.updated":
      if (typeof data.post_id !== "number" || typeof data.cheer_count !== "number") return null;
      return {
        type: "cheer.updated",
        post_id: data.post_id,
        cheer_count: data.cheer_count,
        ...(typeof data.cheered_by_me === "boolean" ? { cheered_by_me: data.cheered_by_me } : {}),
      };
    default:
      return null;
  }
}

export type LiveClientOptions = {
  onEvent: (event: LiveEvent) => void;
  onStatus?: (status: LiveStatus) => void;
  /** Called on each "ready" after the first, so the page can catch up on what it missed. */
  onReconnect?: () => void;
  url?: string;
  /** Defaults to the browser's WebSocket. */
  socket?: SocketFactory;
  token?: () => string | null;
  random?: () => number;
};

export type LiveClient = { stop: () => void; status: () => LiveStatus };

export function createLiveClient(options: LiveClientOptions): LiveClient {
  const url = options.url ?? liveUrl();
  const makeSocket: SocketFactory = options.socket ?? ((u) => new WebSocket(u));
  const readToken = options.token ?? (() => getToken());
  const random = options.random ?? Math.random;

  let status: LiveStatus = "connecting";
  let socket: SocketLike | null = null;
  let attempt = 0;
  let everReady = false;
  let stopped = false;
  let retryTimer: ReturnType<typeof setTimeout> | null = null;
  let pingTimer: ReturnType<typeof setInterval> | null = null;
  let sentToken: string | null = null;

  function setStatus(next: LiveStatus) {
    if (next === status) return;
    status = next;
    options.onStatus?.(next);
  }

  function clearTimers() {
    if (retryTimer !== null) clearTimeout(retryTimer);
    if (pingTimer !== null) clearInterval(pingTimer);
    retryTimer = pingTimer = null;
  }

  function detach(ws: SocketLike) {
    ws.onopen = ws.onmessage = ws.onclose = ws.onerror = null;
  }

  /**
   * Stop for good because we are signed out; clearing the token sends the app to /login.
   * Only clear it if it is still the token this socket used: a newer login must survive an old socket's 1008.
   */
  function signedOut(sent: string | null = null) {
    stop();
    if (sent === null || readToken() === sent) clearToken();
  }

  function connect() {
    retryTimer = null;
    if (stopped) return;
    const token = readToken();
    if (!token) {
      signedOut();
      return;
    }
    let ws: SocketLike;
    try {
      ws = makeSocket(url);
    } catch {
      scheduleReconnect();
      return;
    }
    socket = ws;
    sentToken = token;
    ws.onopen = () => {
      // Auth goes in the first message, never in the URL.
      ws.send(JSON.stringify({ type: "auth", token }));
      pingTimer = setInterval(() => {
        if (ws.readyState === OPEN) ws.send(JSON.stringify({ type: "ping" }));
      }, PING_MS);
    };
    ws.onmessage = (message) => {
      let data: unknown;
      try {
        data = JSON.parse(String(message.data));
      } catch {
        return;
      }
      if (isObject(data) && data.type === "ready") {
        attempt = 0;
        setStatus("live");
        if (everReady) options.onReconnect?.();
        everReady = true;
        return;
      }
      const event = parseEvent(data);
      if (event) options.onEvent(event);
    };
    ws.onerror = () => {
      // A close event always follows; it decides what to do.
    };
    ws.onclose = (event) => {
      detach(ws);
      if (socket === ws) socket = null;
      if (pingTimer !== null) clearInterval(pingTimer);
      pingTimer = null;
      if (stopped) return;
      if (event.code === POLICY_VIOLATION) {
        // Missing, invalid or expired token: reconnecting can't help.
        signedOut(token);
        return;
      }
      scheduleReconnect();
    };
  }

  /** The stored token changed (log in as someone else, or a refreshed login): reconnect with it now. */
  function onTokenChange() {
    if (stopped || sentToken === null) return;
    const now = readToken();
    if (now === sentToken) return;
    if (now === null) {
      stop(); // signed out; the app redirects
      return;
    }
    const old = socket;
    socket = null;
    if (pingTimer !== null) clearInterval(pingTimer);
    if (retryTimer !== null) clearTimeout(retryTimer);
    pingTimer = retryTimer = null;
    if (old) {
      detach(old);
      try {
        old.close(1000, "token changed");
      } catch {
        // already closed
      }
    }
    attempt = 0;
    setStatus("connecting");
    connect();
  }
  const unsubscribeToken = subscribe(onTokenChange);

  function scheduleReconnect() {
    if (stopped) return;
    setStatus("reconnecting");
    const delay = backoffDelay(attempt, random);
    attempt += 1;
    retryTimer = setTimeout(connect, delay);
  }

  function stop() {
    if (stopped) return;
    stopped = true;
    unsubscribeToken();
    clearTimers();
    const ws = socket;
    socket = null;
    if (ws) {
      detach(ws);
      try {
        ws.close(1000, "bye");
      } catch {
        // already closed
      }
    }
    setStatus("stopped");
  }

  connect();
  return { stop, status: () => status };
}
