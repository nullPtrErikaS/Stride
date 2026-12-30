// Held-out reviewer tests for W1b/W1c. Copy into web/src/components/ to run.
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { SessionProvider, type Session } from "@/components/AppShell";
import { setToken } from "@/lib/auth";
import { EMPTY_FEED, feedReducer, upsertPost } from "@/lib/feed";
import { todayIn } from "@/lib/streak";
import { deferred, json, makePost, makeUser, mockApi, streak } from "@/test/api-mock";
import { TestSession } from "@/test/session";
import { FeedView } from "./FeedView";

vi.mock("next/navigation", async () => (await import("@/test/next-navigation")).navigationModule());

beforeEach(() => setToken("tok", 3600));
const me = makeUser();
const renderFeed = () => render(<TestSession user={me}><FeedView /></TestSession>);

describe("feed store (W1d readiness)", () => {
  it("a live post.created for a post already on screen replaces it, never duplicates, and keeps order", () => {
    const a = makePost({ id: 10, created_at: "2026-12-30T10:00:00Z" });
    const b = makePost({ id: 11, created_at: "2026-12-30T10:00:00Z" });
    const c = makePost({ id: 9, created_at: "2026-12-30T11:00:00Z" });
    let s = feedReducer(EMPTY_FEED, { type: "page", page: { items: [a, b], next_cursor: "x" } });
    s = feedReducer(s, { type: "upsert", post: { ...a, text: "edited" } });
    s = feedReducer(s, { type: "upsert", post: c });
    expect(s.items.map((p) => p.id)).toEqual([9, 11, 10]);
    expect(s.items.find((p) => p.id === 10)!.text).toBe("edited");
    expect(s.nextCursor).toBe("x");
    // removing or cheering something unknown is a no-op with the same reference
    expect(feedReducer(s, { type: "remove", id: 999 })).toBe(s);
    expect(feedReducer(s, { type: "cheer", id: 999, cheered: true })).toBe(s);
    // server count wins over optimistic arithmetic
    const cheered = feedReducer(s, { type: "cheer", id: 9, cheered: true, count: 7 });
    expect(cheered.items[0]).toMatchObject({ cheered_by_me: true, cheer_count: 7 });
    expect(upsertPost([], a)).toHaveLength(1);
  });
});

describe("paging", () => {
  it("Load more sends the cursor and an overlapping page adds no duplicates", async () => {
    const p1 = [makePost({ id: 5, created_at: "2026-12-30T12:00:00Z" }), makePost({ id: 4, created_at: "2026-12-30T11:00:00Z" })];
    const p2 = [makePost({ id: 4, created_at: "2026-12-30T11:00:00Z" }), makePost({ id: 3, created_at: "2026-12-30T10:00:00Z" })];
    const api = mockApi({ "GET /feed": [() => json(200, { items: p1, next_cursor: "c1" }), () => json(200, { items: p2, next_cursor: null })] });
    renderFeed();
    await userEvent.setup().click(await screen.findByRole("button", { name: "Load more" }));
    await screen.findByText("You're all caught up.");
    expect(screen.getAllByRole("article")).toHaveLength(3);
    expect(new URL(api.calls("GET /feed")[1]![0] as string).searchParams.get("cursor")).toBe("c1");
  });
});

describe("cheer rollback", () => {
  it("a failed cheer restores pressed state and count and says so", async () => {
    const hold = deferred<Response>();
    mockApi({
      "GET /feed": () => json(200, { items: [makePost({ id: 1, cheer_count: 2 })], next_cursor: null }),
      "POST /posts/1/cheer": () => hold.promise,
    });
    renderFeed();
    const button = await screen.findByRole("button", { name: /Cheer/ });
    await userEvent.setup().click(button);
    expect(button).toHaveAttribute("aria-pressed", "true");
    expect(within(button).getByTestId("cheer-count")).toHaveTextContent("3");
    hold.resolve(json(500, {}));
    await screen.findByRole("alert");
    expect(button).toHaveAttribute("aria-pressed", "false");
    expect(within(button).getByTestId("cheer-count")).toHaveTextContent("2");
  });
});

describe("delete (reviewer findings; expected to fail on item/W1bc)", () => {
  it("deleting today's post re-reads the streak so the card doesn't say 'Today's in' wrongly", async () => {
    const refreshUser = vi.fn(async () => {});
    const user = makeUser({ streak: streak(1, 1, true, todayIn("UTC")) });
    const session: Session = { user, setUser: () => {}, refreshUser, logOut: () => {} };
    mockApi({
      "GET /feed": () => json(200, { items: [makePost({ id: 7, author: { id: 1, username: "maya", display_name: "Maya" } })], next_cursor: null }),
      "DELETE /posts/7": () => json(204),
    });
    render(<SessionProvider value={session}><FeedView /></SessionProvider>);
    const u = userEvent.setup();
    // Delete moved into the post's ⋯ menu.
    await u.click(await screen.findByRole("button", { name: "Post options" }));
    await u.click(screen.getByRole("menuitem", { name: "Delete post" }));
    await u.click(screen.getByRole("button", { name: "Delete" }));
    await waitFor(() => expect(screen.queryByRole("article")).not.toBeInTheDocument());
    expect(refreshUser).toHaveBeenCalled();
  });

  it("focus lands somewhere sensible (not <body>) after a post is deleted", async () => {
    mockApi({
      "GET /feed": () => json(200, { items: [makePost({ id: 8, author: { id: 1, username: "maya", display_name: "Maya" } }), makePost({ id: 6 })], next_cursor: null }),
      "DELETE /posts/8": () => json(204),
    });
    renderFeed();
    const u = userEvent.setup();
    // Delete moved into the post's ⋯ menu.
    await u.click(await screen.findByRole("button", { name: "Post options" }));
    await u.click(screen.getByRole("menuitem", { name: "Delete post" }));
    await u.click(screen.getByRole("button", { name: "Delete" }));
    await waitFor(() => expect(screen.getAllByRole("article")).toHaveLength(1));
    expect(document.activeElement).not.toBe(document.body);
  });
});
