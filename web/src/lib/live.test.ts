import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FakeSocket } from "@/test/fake-socket";
import { getToken, setToken } from "./auth";
import { BACKOFF_MAX_MS, PING_MS, backoffDelay, createLiveClient, liveUrl, parseEvent, type LiveEvent, type LiveStatus } from "./live";

const TOKEN = "secret.jwt.token";
const post = { id: 7, text: "Ran", created_at: "2026-12-30T10:00:00Z", local_date: "2026-12-30", cheer_count: 0, cheered_by_me: false, author: { id: 2, username: "sam", display_name: "Sam" } };

function start(extra: Partial<Parameters<typeof createLiveClient>[0]> = {}) {
  const events: LiveEvent[] = [];
  const statuses: LiveStatus[] = [];
  const onReconnect = vi.fn();
  const client = createLiveClient({
    url: "ws://api.test/ws",
    socket: (u) => new FakeSocket(u),
    random: () => 0.5, // no jitter: delays are exactly 1 s, 2 s, 4 s…
    onEvent: (e) => events.push(e),
    onStatus: (s) => statuses.push(s),
    onReconnect,
    ...extra,
  });
  return { client, events, statuses, onReconnect };
}

beforeEach(() => {
  vi.useFakeTimers();
  setToken(TOKEN, 3600);
});
afterEach(() => vi.useRealTimers());

describe("liveUrl", () => {
  it("maps http to ws and https to wss, and appends /ws", () => {
    expect(liveUrl("http://localhost:8768")).toBe("ws://localhost:8768/ws");
    expect(liveUrl("https://api.stride.app/")).toBe("wss://api.stride.app/ws");
    expect(liveUrl("HTTPS://x.test/api")).toBe("wss://x.test/api/ws");
  });

  it("defaults to the configured API URL", () => {
    expect(liveUrl()).toMatch(/^wss?:\/\/.+\/ws$/);
  });
});

describe("backoffDelay", () => {
  it("doubles from 1 s and caps at 30 s", () => {
    const mid = () => 0.5;
    expect([0, 1, 2, 3, 4, 5, 6, 10].map((n) => backoffDelay(n, mid))).toEqual([1000, 2000, 4000, 8000, 16000, 30000, 30000, 30000]);
  });

  it("adds jitter of +-50% but never above the cap", () => {
    expect(backoffDelay(0, () => 0)).toBe(500);
    expect(backoffDelay(0, () => 0.999)).toBe(1499);
    expect(backoffDelay(8, () => 0.999)).toBe(BACKOFF_MAX_MS);
  });
});

describe("parseEvent", () => {
  it("accepts the three event types", () => {
    expect(parseEvent({ type: "post.created", post })).toEqual({ type: "post.created", post });
    expect(parseEvent({ type: "post.deleted", post_id: 3 })).toEqual({ type: "post.deleted", post_id: 3 });
    expect(parseEvent({ type: "cheer.updated", post_id: 3, cheer_count: 2, cheered_by_me: true })).toEqual({ type: "cheer.updated", post_id: 3, cheer_count: 2, cheered_by_me: true });
    expect(parseEvent({ type: "cheer.updated", post_id: 3, cheer_count: 2 })).toEqual({ type: "cheer.updated", post_id: 3, cheer_count: 2 });
  });

  it("rejects junk", () => {
    for (const junk of [null, 3, "x", {}, { type: "pong" }, { type: "post.created" }, { type: "post.created", post: { id: "1" } }, { type: "post.created", post: { id: 1 } }, { type: "post.deleted" }, { type: "cheer.updated", post_id: 1 }]) {
      expect(parseEvent(junk)).toBeNull();
    }
  });
});

describe("createLiveClient", () => {
  it("authenticates with the first message, never in the URL, and goes live on ready", () => {
    const { client, statuses } = start();
    const ws = FakeSocket.last();
    expect(ws.url).toBe("ws://api.test/ws");
    expect(ws.url).not.toContain(TOKEN);
    expect(client.status()).toBe("connecting");
    ws.open();
    expect(ws.messages[0]).toEqual({ type: "auth", token: TOKEN });
    expect(client.status()).toBe("connecting");
    ws.serverSend({ type: "ready", user_id: 1 });
    expect(client.status()).toBe("live");
    expect(statuses).toEqual(["live"]);
  });

  it("passes events on and ignores pong, junk and unknown types", () => {
    const { events } = start();
    const ws = FakeSocket.last();
    ws.open();
    ws.serverSend({ type: "ready", user_id: 1 });
    ws.serverSend({ type: "pong" });
    ws.serverSend("not json{");
    ws.serverSend({ type: "something.new" });
    ws.serverSend({ type: "post.created", post });
    ws.serverSend({ type: "post.deleted", post_id: 7 });
    ws.serverSend({ type: "cheer.updated", post_id: 7, cheer_count: 1, cheered_by_me: false });
    expect(events.map((e) => e.type)).toEqual(["post.created", "post.deleted", "cheer.updated"]);
  });

  it("pings every 25 s while open, and stops pinging once closed", () => {
    start();
    const ws = FakeSocket.last();
    ws.open();
    ws.serverSend({ type: "ready", user_id: 1 });
    vi.advanceTimersByTime(PING_MS - 1);
    expect(ws.messages).toHaveLength(1);
    vi.advanceTimersByTime(1);
    expect(ws.messages[1]).toEqual({ type: "ping" });
    vi.advanceTimersByTime(PING_MS * 2);
    expect(ws.messages.filter((m) => (m as { type: string }).type === "ping")).toHaveLength(3);
    ws.serverClose(1006);
    vi.advanceTimersByTime(PING_MS);
    expect(ws.sent).toHaveLength(4);
  });

  it("reconnects with exponential backoff after unexpected closes, and resets once ready", () => {
    const { client, onReconnect, statuses } = start();
    FakeSocket.last().serverClose(1006); // never opened (server down)
    expect(client.status()).toBe("reconnecting");
    const waits: number[] = [];
    for (let i = 0; i < 7; i++) {
      const before = FakeSocket.instances.length;
      let waited = 0;
      while (FakeSocket.instances.length === before) {
        vi.advanceTimersByTime(250);
        waited += 250;
      }
      waits.push(waited);
      FakeSocket.last().serverClose(1011);
    }
    expect(waits).toEqual([1000, 2000, 4000, 8000, 16000, 30000, 30000]);

    // A socket that gets ready resets the backoff and asks the page to catch up only on reconnects.
    vi.advanceTimersByTime(30000);
    const ws = FakeSocket.last();
    ws.open();
    ws.serverSend({ type: "ready", user_id: 1 });
    expect(client.status()).toBe("live");
    expect(onReconnect).not.toHaveBeenCalled(); // first ready ever
    ws.serverClose(1013, "too slow");
    vi.advanceTimersByTime(999);
    const count = FakeSocket.instances.length;
    vi.advanceTimersByTime(1);
    expect(FakeSocket.instances.length).toBe(count + 1);
    FakeSocket.last().open();
    FakeSocket.last().serverSend({ type: "ready", user_id: 1 });
    expect(onReconnect).toHaveBeenCalledTimes(1);
    expect(statuses).toEqual(["reconnecting", "live", "reconnecting", "live"]);
  });

  it("stops and clears the token on close 1008 (missing, invalid or expired token)", () => {
    const { client } = start();
    const ws = FakeSocket.last();
    ws.open();
    ws.serverSend({ type: "ready", user_id: 1 });
    ws.serverClose(1008, "token expired");
    expect(client.status()).toBe("stopped");
    expect(getToken()).toBeNull();
    vi.advanceTimersByTime(120_000);
    expect(FakeSocket.instances).toHaveLength(1);
  });

  it("does not connect without a token, and stops if the token is gone when retrying", () => {
    window.localStorage.clear();
    const { client } = start();
    expect(FakeSocket.instances).toHaveLength(0);
    expect(client.status()).toBe("stopped");

    setToken(TOKEN, 3600);
    const second = start();
    FakeSocket.last().serverClose(1006);
    window.localStorage.clear();
    vi.advanceTimersByTime(1000);
    expect(FakeSocket.instances).toHaveLength(1);
    expect(second.client.status()).toBe("stopped");
  });

  it("stop() closes the socket and cancels any pending reconnect", () => {
    const { client, statuses } = start();
    const ws = FakeSocket.last();
    ws.open();
    client.stop();
    expect(ws.closedWith).toEqual({ code: 1000, reason: "bye" });
    expect(client.status()).toBe("stopped");
    client.stop(); // idempotent
    expect(statuses).toEqual(["stopped"]);

    const other = start();
    FakeSocket.last().serverClose(1006);
    other.client.stop();
    vi.advanceTimersByTime(60_000);
    expect(FakeSocket.instances).toHaveLength(2);
    expect(getToken()).toBe(TOKEN); // a normal stop keeps you signed in
  });

  it("retries when the socket can't even be constructed", () => {
    let calls = 0;
    const { client } = start({
      socket: (u) => {
        calls += 1;
        if (calls === 1) throw new Error("bad url");
        return new FakeSocket(u);
      },
    });
    expect(client.status()).toBe("reconnecting");
    vi.advanceTimersByTime(1000);
    expect(FakeSocket.instances).toHaveLength(1);
  });

  it("uses the browser WebSocket and the stored token by default", () => {
    const client = createLiveClient({ onEvent: () => {} });
    const ws = FakeSocket.last();
    expect(ws.url).toMatch(/\/ws$/);
    ws.open();
    ws.error(); // errors alone change nothing; the close decides
    expect(ws.messages[0]).toEqual({ type: "auth", token: TOKEN });
    client.stop();
  });
});
