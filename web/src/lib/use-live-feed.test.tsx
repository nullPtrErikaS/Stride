import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { FeedView } from "@/components/FeedView";
import { deferred, json, makePost, makeUser, mockApi } from "@/test/api-mock";
import { FakeSocket } from "@/test/fake-socket";
import { TestSession } from "@/test/session";
import { getToken, setToken } from "./auth";
import { todayIn } from "./streak";
import { liveAction } from "./use-live-feed";

vi.mock("next/navigation", async () => (await import("@/test/next-navigation")).navigationModule());

const me = makeUser();
const mine = (extra = {}) => makePost({ author: { id: 1, username: "maya", display_name: "Maya" }, ...extra });

beforeEach(() => setToken("tok", 3600));

function renderFeed() {
  return render(
    <TestSession user={me}>
      <FeedView />
    </TestSession>,
  );
}

/** Open the feed's socket and finish the handshake. */
function connect() {
  const ws = FakeSocket.last();
  act(() => {
    ws.open();
    ws.serverSend({ type: "ready", user_id: 1 });
  });
  return ws;
}

const send = (ws: FakeSocket, data: unknown) => act(() => ws.serverSend(data));
const texts = () => screen.queryAllByRole("article").map((a) => a.querySelector("p")!.textContent);

describe("liveAction", () => {
  it("maps each event to a feed action", () => {
    const post = makePost({ id: 3 });
    expect(liveAction({ type: "post.created", post }, 1)).toEqual({ type: "live", post, viewerId: 1 });
    expect(liveAction({ type: "post.deleted", post_id: 3 }, 1)).toEqual({ type: "remove", id: 3 });
    expect(liveAction({ type: "cheer.updated", post_id: 3, cheer_count: 4 }, 1)).toEqual({ type: "cheer", id: 3, count: 4, cheered: undefined });
  });
});

describe("live feed in FeedView", () => {
  it("authenticates with the first message and shows Live, then Reconnecting…", async () => {
    mockApi({ "GET /feed": () => json(200, { items: [], next_cursor: null }) });
    renderFeed();
    await screen.findByText("Your feed is quiet");
    const ws = FakeSocket.last();
    expect(ws.url).toMatch(/^ws:\/\/.+\/ws$/);
    expect(ws.url).not.toContain("tok");
    expect(screen.getByTestId("live-status")).toHaveTextContent("Connecting…");
    connect();
    expect(ws.messages[0]).toEqual({ type: "auth", token: "tok" });
    expect(screen.getByTestId("live-status")).toHaveTextContent("Live");
    expect(screen.getByTestId("live-status")).toHaveAttribute("role", "status");
    act(() => ws.serverClose(1006));
    expect(screen.getByTestId("live-status")).toHaveTextContent("Reconnecting…");
  });

  it("adds, removes and re-counts posts from events", async () => {
    mockApi({ "GET /feed": () => json(200, { items: [makePost({ id: 5, text: "Old", created_at: "2026-12-29T10:00:00Z", cheer_count: 1, cheered_by_me: true })], next_cursor: null }) });
    renderFeed();
    await screen.findByText("Old");
    const ws = connect();
    send(ws, { type: "post.created", post: makePost({ id: 6, text: "Fresh", created_at: "2026-12-30T10:00:00Z" }) });
    expect(texts()).toEqual(["Fresh", "Old"]);
    send(ws, { type: "post.created", post: makePost({ id: 6, text: "Fresh", created_at: "2026-12-30T10:00:00Z" }) });
    expect(texts()).toEqual(["Fresh", "Old"]);
    // Count-only update keeps my own cheered flag.
    send(ws, { type: "cheer.updated", post_id: 5, cheer_count: 4 });
    const old = screen.getAllByRole("article")[1]!;
    expect(within(old).getByTestId("cheer-count")).toHaveTextContent("4");
    expect(within(old).getByRole("button", { name: /^Cheer/ })).toHaveAttribute("aria-pressed", "true");
    send(ws, { type: "cheer.updated", post_id: 5, cheer_count: 3, cheered_by_me: false });
    expect(within(old).getByRole("button", { name: /^Cheer/ })).toHaveAttribute("aria-pressed", "false");
    send(ws, { type: "post.deleted", post_id: 6 });
    expect(texts()).toEqual(["Old"]);
  });

  it("never shows my post twice when its live event beats the POST response", async () => {
    const save = deferred<Response>();
    mockApi({ "GET /feed": () => json(200, { items: [], next_cursor: null }), "POST /posts": () => save.promise });
    renderFeed();
    await screen.findByText("Your feed is quiet");
    const ws = connect();
    const u = userEvent.setup();
    await u.type(screen.getByLabelText("What did you get done today?"), "Shipped live");
    await u.click(screen.getByRole("button", { name: "Post" }));
    expect(screen.getAllByRole("article")).toHaveLength(1);
    expect(screen.getByText("Posting…", { selector: "span" })).toBeInTheDocument();

    const saved = mine({ id: 90, text: "Shipped live", created_at: new Date().toISOString(), local_date: todayIn("UTC") });
    send(ws, { type: "post.created", post: saved });
    expect(screen.getAllByRole("article")).toHaveLength(1);
    expect(screen.getByRole("article")).not.toHaveAttribute("aria-busy");

    await act(async () => save.resolve(json(201, saved)));
    // The post went through, so the composer folds to "Today's in".
    await waitFor(() => expect(screen.getByTestId("composer-done")).toBeInTheDocument());
    expect(screen.getAllByRole("article")).toHaveLength(1);
    // A late duplicate event changes nothing.
    send(ws, { type: "post.created", post: saved });
    expect(screen.getAllByRole("article")).toHaveLength(1);
  });

  it("catches up on reconnect by merging the first page", async () => {
    const api = mockApi({
      "GET /feed": [
        () => json(200, { items: [makePost({ id: 5, text: "Old", created_at: "2026-12-29T10:00:00Z" })], next_cursor: "c1" }),
        () => json(200, { items: [makePost({ id: 8, text: "Missed", created_at: "2026-12-30T11:00:00Z" })], next_cursor: "other" }),
      ],
    });
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      renderFeed();
      await screen.findByText("Old");
      const ws = connect();
      act(() => ws.serverClose(1006));
      await act(async () => vi.advanceTimersByTime(1500));
      connect();
      expect(await screen.findByText("Missed")).toBeInTheDocument();
      expect(texts()).toEqual(["Missed", "Old"]);
      expect(api.calls("GET /feed")).toHaveLength(2);
      // The cursor for "Load more" is still the original one.
      expect(screen.getByRole("button", { name: "Load more" })).toBeInTheDocument();
    } finally {
      vi.useRealTimers();
    }
  });

  it("stops and signs out when the server rejects the token (1008)", async () => {
    mockApi({ "GET /feed": () => json(200, { items: [], next_cursor: null }) });
    renderFeed();
    await screen.findByText("Your feed is quiet");
    const ws = connect();
    act(() => ws.serverClose(1008, "token expired"));
    expect(getToken()).toBeNull();
    expect(screen.getByTestId("live-status")).toHaveTextContent("");
  });

  it("closes the socket when the feed unmounts", async () => {
    mockApi({ "GET /feed": () => json(200, { items: [], next_cursor: null }) });
    const { unmount } = renderFeed();
    await screen.findByText("Your feed is quiet");
    const ws = connect();
    unmount();
    expect(ws.closedWith?.code).toBe(1000);
  });
});
