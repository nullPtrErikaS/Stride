// Held-out reviewer tests for W1d (live feed). Copy into web/src/lib/ to run.
// Plain .ts (no JSX) so it can sit anywhere under src/.
import { act, render, screen } from "@testing-library/react";
import { StrictMode, createElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FeedView } from "@/components/FeedView";
import { getToken, setToken } from "@/lib/auth";
import { EMPTY_FEED, feedReducer } from "@/lib/feed";
import { createLiveClient, parseEvent } from "@/lib/live";
import { json, makePost, makeUser, mockApi } from "@/test/api-mock";
import { FakeSocket } from "@/test/fake-socket";
import { TestSession } from "@/test/session";

vi.mock("next/navigation", async () => (await import("@/test/next-navigation")).navigationModule());

const me = makeUser();
const mineAuthor = { id: 1, username: "maya", display_name: "Maya" };
const factory = (u: string) => new FakeSocket(u);
const openSockets = () => FakeSocket.instances.filter((s) => s.closedWith === null && s.readyState !== FakeSocket.CLOSED);

beforeEach(() => setToken("tok", 3600));
afterEach(() => vi.useRealTimers());

function renderFeed(strict = false) {
  // eslint-disable-next-line react/no-children-prop -- TestSession requires children as a prop in its type
  const tree = createElement(TestSession, { user: me, children: createElement(FeedView) });
  return render(strict ? createElement(StrictMode, null, tree) : tree);
}

describe("W1d held-out: socket lifecycle", () => {
  it("StrictMode double-mount leaves exactly one live socket, and a stale socket's events are ignored", async () => {
    mockApi({ "GET /feed": () => json(200, { items: [], next_cursor: null }) });
    renderFeed(true);
    await screen.findByText("Your feed is quiet");
    expect(openSockets()).toHaveLength(1);
    const live = openSockets()[0]!;
    // Every other socket was closed and detached.
    for (const s of FakeSocket.instances) if (s !== live) expect(s.onmessage).toBeNull();
    act(() => {
      live.open();
      live.serverSend({ type: "ready", user_id: 1 });
      live.serverSend({ type: "post.created", post: makePost({ id: 9, text: "Once" }) });
    });
    expect(screen.getAllByText("Once")).toHaveLength(1);
    expect(live.messages.filter((m) => (m as { type: string }).type === "auth")).toHaveLength(1);
  });

  it("unmount while still CONNECTING closes the socket and never reconnects", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    mockApi({ "GET /feed": () => json(200, { items: [], next_cursor: null }) });
    const { unmount } = renderFeed();
    await screen.findByText("Your feed is quiet");
    const ws = FakeSocket.last();
    unmount();
    expect(ws.closedWith?.code).toBe(1000);
    // A late close from the browser must not schedule anything.
    act(() => ws.serverClose(1006));
    await act(async () => vi.advanceTimersByTime(120_000));
    expect(FakeSocket.instances).toHaveLength(1);
  });

  it("a 1008 on a socket opened with an OLD token does not clear a newer token saved since", () => {
    const client = createLiveClient({ onEvent: () => {}, socket: factory, url: "ws://x/ws" });
    const ws = FakeSocket.last();
    ws.open();
    ws.serverSend({ type: "ready", user_id: 1 });
    expect(ws.messages[0]).toEqual({ type: "auth", token: "tok" });
    // Signed in again (e.g. another tab) before the server noticed the old token expired.
    setToken("tok-new", 3600);
    ws.serverClose(1008, "token expired");
    expect(getToken()).toBe("tok-new");
    client.stop();
  });

  it("when the stored token changes to another one, the socket authenticated with the old token is not kept", () => {
    const client = createLiveClient({ onEvent: () => {}, socket: factory, url: "ws://x/ws" });
    const first = FakeSocket.last();
    first.open();
    first.serverSend({ type: "ready", user_id: 1 });
    setToken("tok-other-user", 3600);
    // Either the client reconnects with the new token or it stops; it must not keep streaming user 1's feed.
    const stillOldOnly = first.closedWith === null && FakeSocket.instances.length === 1;
    expect(stillOldOnly).toBe(false);
    client.stop();
  });
});

describe("W1d held-out: events", () => {
  it("rejects a post.created whose post is missing fields the UI renders", () => {
    expect(parseEvent({ type: "post.created", post: { id: 5, author: { id: 2 } } })).toBeNull();
    expect(parseEvent({ type: "post.created", post: { id: 5, text: "x", created_at: "2026-12-30T10:00:00Z", author: { id: 2, username: 7 } } })).toBeNull();
  });

  it("a malformed post.created does not crash the feed", async () => {
    mockApi({ "GET /feed": () => json(200, { items: [makePost({ id: 1, text: "Kept" })], next_cursor: null }) });
    renderFeed();
    await screen.findByText("Kept");
    const ws = FakeSocket.last();
    act(() => {
      ws.open();
      ws.serverSend({ type: "ready", user_id: 1 });
    });
    act(() => ws.serverSend({ type: "post.created", post: { id: 77, author: { id: 3 } } }));
    expect(screen.getByText("Kept")).toBeInTheDocument();
    expect(screen.getAllByRole("article")).toHaveLength(1);
  });

  it("two pending posts with the same text: one live event replaces one temp, both settle, no duplicates", () => {
    const temp1 = makePost({ id: -1, text: "Same", author: mineAuthor, created_at: "2026-12-30T10:00:00Z" });
    const temp2 = makePost({ id: -2, text: "Same", author: mineAuthor, created_at: "2026-12-30T10:00:01Z" });
    const saved1 = makePost({ id: 41, text: "Same", author: mineAuthor, created_at: "2026-12-30T10:00:00Z" });
    const saved2 = makePost({ id: 42, text: "Same", author: mineAuthor, created_at: "2026-12-30T10:00:01Z" });
    let s = feedReducer(EMPTY_FEED, { type: "upsert", post: temp1 });
    s = feedReducer(s, { type: "upsert", post: temp2 });
    s = feedReducer(s, { type: "live", post: saved1, viewerId: 1 });
    expect(s.items.map((p) => p.id).sort()).toEqual([-2, 41]);
    s = feedReducer(s, { type: "settle", tempId: -1, post: saved1 });
    s = feedReducer(s, { type: "live", post: saved2, viewerId: 1 });
    s = feedReducer(s, { type: "settle", tempId: -2, post: saved2 });
    expect(s.items.map((p) => p.id)).toEqual([42, 41]);
  });

  it("a count-only cheer.updated keeps my own flag; Load more after live posts keeps order and no dupes", () => {
    const a = makePost({ id: 10, created_at: "2026-12-30T10:00:00Z", cheered_by_me: true, cheer_count: 2 });
    const b = makePost({ id: 9, created_at: "2026-12-29T10:00:00Z" });
    let s = feedReducer(EMPTY_FEED, { type: "page", page: { items: [a], next_cursor: "c1" }, replace: true });
    s = feedReducer(s, { type: "cheer", id: 10, count: 5 });
    expect(s.items[0]).toMatchObject({ cheered_by_me: true, cheer_count: 5 });
    const live = makePost({ id: 11, created_at: "2026-12-30T12:00:00Z" });
    s = feedReducer(s, { type: "live", post: live, viewerId: 1 });
    s = feedReducer(s, { type: "page", page: { items: [a, b], next_cursor: null } });
    expect(s.items.map((p) => p.id)).toEqual([11, 10, 9]);
    expect(s.nextCursor).toBeNull();
  });
});
