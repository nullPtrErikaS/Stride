/** The feed's newer pieces: folded composer, day headers, the 7-day strip, milestone chip and the desktop rail. */
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setToken } from "@/lib/auth";
import { addDays, todayIn } from "@/lib/streak";
import { JO, SAM, json, makePost, makeUser, mockApi, streak } from "@/test/api-mock";
import { TestSession } from "@/test/session";
import { FeedView } from "./FeedView";

vi.mock("next/navigation", async () => (await import("@/test/next-navigation")).navigationModule());

const today = todayIn("UTC");
const yesterday = addDays(today, -1);
const MAYA = { id: 1, username: "maya", display_name: "Maya" };
const empty = () => json(200, { items: [], next_cursor: null });

beforeEach(() => setToken("tok", 3600));

function renderFeed(user = makeUser()) {
  return render(
    <TestSession user={user}>
      <FeedView />
    </TestSession>,
  );
}

describe("composer once today is in", () => {
  it("folds to Today's in; Add another opens the box and Cancel folds it again", async () => {
    mockApi({ "GET /feed": empty });
    renderFeed(makeUser({ streak: streak(3, 3, true, today) }));
    await screen.findByText("Your feed is quiet");
    expect(screen.getByTestId("composer-done")).toHaveTextContent("Today's in");
    expect(screen.queryByRole("textbox")).not.toBeInTheDocument();
    const u = userEvent.setup();
    await u.click(screen.getByRole("button", { name: "Add another" }));
    const box = screen.getByLabelText("What else did you get done?");
    expect(box).toHaveFocus();
    expect(screen.getByRole("button", { name: "Post" })).toBeDisabled();
    await u.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.queryByRole("textbox")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Add another" })).toHaveFocus();
  });

  it("stays open while it holds text (no Cancel then), and posts another win", async () => {
    const api = mockApi({ "GET /feed": empty, "POST /posts": () => json(201, makePost({ author: MAYA, text: "Second", local_date: today, created_at: new Date().toISOString() })) });
    renderFeed(makeUser({ streak: streak(3, 3, true, today) }));
    const u = userEvent.setup();
    await u.click(await screen.findByRole("button", { name: "Add another" }));
    await u.type(screen.getByRole("textbox"), "Second");
    expect(screen.queryByRole("button", { name: "Cancel" })).not.toBeInTheDocument();
    await u.click(screen.getByRole("button", { name: "Post" }));
    await waitFor(() => expect(screen.getByRole("button", { name: "Add another" })).toHaveFocus());
    expect(api.calls("POST /posts")).toHaveLength(1);
    expect(screen.getByText("Second")).toBeInTheDocument();
  });

  it("shows the full box when today isn't in yet", async () => {
    mockApi({ "GET /feed": empty });
    renderFeed(makeUser({ streak: streak(3, 3, true, yesterday) }));
    expect(screen.getByLabelText("What did you get done today?")).toBeInTheDocument();
    expect(screen.queryByTestId("composer-done")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Cancel" })).not.toBeInTheDocument();
  });
});

describe("streak hero", () => {
  it("shows longest, the next milestone and a 7-day strip from the streak and my own posts", async () => {
    const older = addDays(today, -5);
    mockApi({
      "GET /feed": () =>
        json(200, {
          items: [
            makePost({ id: 3, author: MAYA, local_date: older, created_at: `${older}T12:00:00Z` }),
            makePost({ id: 2, author: SAM, local_date: addDays(today, -3), created_at: `${addDays(today, -3)}T12:00:00Z` }),
          ],
          next_cursor: null,
        }),
    });
    renderFeed(makeUser({ streak: streak(2, 9, true, yesterday) }));
    await screen.findByText("Post 3");
    expect(screen.getByText("Longest 9")).toBeInTheDocument();
    expect(screen.getByText("Next milestone")).toHaveTextContent("Next milestone 7 days");
    expect(screen.getByText("5 to go")).toBeInTheDocument();
    const strip = screen.getByTestId("week-strip");
    // Yesterday and the day before (the live 2-day run) plus my post 5 days ago; a friend's post doesn't count.
    expect(strip).toHaveAccessibleName("Last 7 days: posted on 3 of 7");
    expect(within(strip).getAllByRole("listitem")).toHaveLength(7);
    expect(within(strip).getByText(/\(today\): no post/)).toBeInTheDocument();
  });
});

describe("feed day headers and milestones", () => {
  it("groups posts under Today and Yesterday", async () => {
    const now = Date.now();
    mockApi({
      "GET /feed": () =>
        json(200, {
          items: [
            makePost({ id: 5, created_at: new Date(now - 60_000).toISOString() }),
            makePost({ id: 4, created_at: `${yesterday}T12:00:00Z` }),
          ],
          next_cursor: null,
        }),
    });
    renderFeed();
    await screen.findByText("Post 5");
    const today = screen.getByRole("region", { name: "Today" });
    expect(within(today).getByText("Post 5")).toBeInTheDocument();
    expect(within(screen.getByRole("region", { name: "Yesterday" })).getByText("Post 4")).toBeInTheDocument();
  });

  it("marks the post that took my streak to a milestone, and only that one", async () => {
    mockApi({
      "GET /feed": () =>
        json(200, {
          items: [
            makePost({ id: 9, author: MAYA, text: "Later today", local_date: today, created_at: new Date().toISOString() }),
            makePost({ id: 8, author: MAYA, text: "First today", local_date: today, created_at: new Date(Date.now() - 60_000).toISOString() }),
            makePost({ id: 7, author: SAM, text: "Sam today", local_date: today }),
          ],
          next_cursor: null,
        }),
    });
    renderFeed(makeUser({ streak: streak(7, 7, true, today) }));
    const first = (await screen.findByText("First today")).closest("article")!;
    expect(within(first).getByText("7-day streak")).toBeInTheDocument();
    expect(screen.getAllByText("7-day streak")).toHaveLength(1);
  });

  it("marks nothing when the streak isn't at a milestone", async () => {
    mockApi({ "GET /feed": () => json(200, { items: [makePost({ id: 8, author: MAYA, local_date: today })], next_cursor: null }) });
    renderFeed(makeUser({ streak: streak(8, 8, true, today) }));
    await screen.findByText("Post 8");
    expect(screen.queryByText(/-day streak$/)).not.toBeInTheDocument();
  });
});

describe("milestone moment", () => {
  afterEach(() => vi.useRealTimers());

  it("marks every milestone day of my live streak, not just today", async () => {
    const week = addDays(today, -7);
    mockApi({
      "GET /feed": () =>
        json(200, {
          items: [
            makePost({ id: 30, author: MAYA, text: "Fourteenth", local_date: today, created_at: new Date().toISOString() }),
            makePost({ id: 20, author: MAYA, text: "Seventh", local_date: week, created_at: `${week}T12:00:00Z` }),
            makePost({ id: 10, author: SAM, text: "Sam's seventh", local_date: week, created_at: `${week}T11:00:00Z` }),
          ],
          next_cursor: null,
        }),
    });
    renderFeed(makeUser({ streak: streak(14, 14, true, today) }));
    expect(within((await screen.findByText("Fourteenth")).closest("article")!).getByText("14-day streak")).toBeInTheDocument();
    expect(within(screen.getByText("Seventh").closest("article")!).getByText("7-day streak")).toBeInTheDocument();
    expect(within(screen.getByText("Sam's seventh").closest("article")!).queryByTestId("milestone-chip")).not.toBeInTheDocument();
    expect(screen.queryByTestId("milestone-toast")).not.toBeInTheDocument();
  });

  it("celebrates when my post takes the streak to a milestone, then the toast goes", async () => {
    mockApi({
      "GET /feed": empty,
      "POST /posts": () => json(201, makePost({ id: 70, author: MAYA, text: "Day seven", local_date: today, created_at: new Date().toISOString() })),
    });
    renderFeed(makeUser({ streak: streak(6, 6, true, yesterday) }));
    const u = userEvent.setup();
    await u.type(await screen.findByLabelText("What did you get done today?"), "Day seven");
    await u.click(screen.getByRole("button", { name: "Post" }));
    const toast = await screen.findByTestId("milestone-toast");
    expect(toast).toHaveTextContent("7 days in a row");
    expect(toast.closest("[role=status]")).not.toBeNull();
    const card = screen.getByText("Day seven").closest("article")!;
    expect(within(card).getByTestId("milestone-chip")).toHaveTextContent("7-day streak");
    expect(within(card).getByTestId("milestone-chip").className).toContain("milestone-shine");
    await u.click(within(toast).getByRole("button", { name: "Dismiss" }));
    expect(screen.queryByTestId("milestone-toast")).not.toBeInTheDocument();
  });

  it("says nothing for a post that doesn't reach a milestone", async () => {
    mockApi({
      "GET /feed": empty,
      "POST /posts": () => json(201, makePost({ id: 71, author: MAYA, text: "Day five", local_date: today, created_at: new Date().toISOString() })),
    });
    renderFeed(makeUser({ streak: streak(4, 4, true, yesterday) }));
    const u = userEvent.setup();
    await u.type(await screen.findByLabelText("What did you get done today?"), "Day five");
    await u.click(screen.getByRole("button", { name: "Post" }));
    await screen.findByRole("button", { name: "Add another" });
    expect(screen.queryByTestId("milestone-toast")).not.toBeInTheDocument();
  });
});

describe("post actions", () => {
  it("keep the cheer in one place: a count slot is always there, and ⋯ (my posts only) sits before it", async () => {
    mockApi({
      "GET /feed": () =>
        json(200, {
          items: [makePost({ id: 3, author: MAYA, cheer_count: 0 }), makePost({ id: 2, cheer_count: 12 }), makePost({ id: 1, cheer_count: 0 })],
          next_cursor: null,
        }),
    });
    renderFeed();
    await screen.findByText("Post 3");
    const clusters = screen.getAllByTestId("post-actions");
    expect(clusters).toHaveLength(3);
    for (const c of clusters) {
      expect(c.lastElementChild).toHaveAttribute("aria-pressed"); // the cheer always ends the row
      expect(within(c).getByTestId("cheer-count").className).toContain("w-[2.5ch]");
    }
    expect(clusters.map((c) => c.children.length)).toEqual([2, 1, 1]);
    expect(within(clusters[0]!).getByRole("button", { name: "Post options" }).className).toContain("group-focus-within/post:opacity-100");
    expect(within(clusters[1]!).queryByRole("button", { name: "Post options" })).not.toBeInTheDocument();
    expect(within(clusters[1]!).getByTestId("cheer-count")).toHaveTextContent("12");
  });
});

describe("desktop rail", () => {
  const wide = (matches: boolean) =>
    vi.stubGlobal("matchMedia", (query: string) => ({ matches, media: query, addEventListener: vi.fn(), removeEventListener: vi.fn() }));
  afterEach(() => vi.unstubAllGlobals());

  it("lists friends by shared streak and links pending requests", async () => {
    wide(true);
    mockApi({
      "GET /feed": empty,
      "GET /friends": () =>
        json(200, [
          { user: JO, since: "2026-12-01T00:00:00Z", friend_streak: streak(0, 2, false, null) },
          { user: SAM, since: "2026-12-01T00:00:00Z", friend_streak: streak(4, 4, true, today) },
        ]),
      "GET /friends/requests": () => json(200, { incoming: [{ user: { id: 9, username: "al", display_name: "Al" }, created_at: "2026-12-30T00:00:00Z" }], outgoing: [] }),
    });
    renderFeed();
    const rail = await screen.findByTestId("feed-rail");
    const names = within(within(rail).getByRole("list")).getAllByRole("link").map((a) => a.textContent);
    expect(names).toEqual(["Sam Lee", "Joan"]);
    expect(within(rail).getByText("4 day friend streak")).toBeInTheDocument();
    expect(within(rail).getByText("Start a streak together")).toBeInTheDocument();
    expect(within(rail).getByRole("link", { name: /Friend request/ })).toHaveAttribute("href", "/friends");
  });

  it("stays out of the way on narrow screens and when its calls fail", async () => {
    wide(false);
    const api = mockApi({ "GET /feed": empty, "GET /friends": () => json(500, {}) });
    renderFeed();
    await screen.findByText("Your feed is quiet");
    // Narrow: no rail and no requests call; only the phone strip asks for friends, and its failure stays quiet.
    await waitFor(() => expect(api.calls("GET /friends")).toHaveLength(1));
    expect(api.calls("GET /friends/requests")).toHaveLength(0);
    expect(screen.queryByTestId("feed-rail")).not.toBeInTheDocument();
    expect(screen.queryByTestId("streaks-strip")).not.toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("loads neither the rail nor the strip while the screen width is unknown", async () => {
    vi.stubGlobal("matchMedia", undefined);
    const api = mockApi({ "GET /feed": empty });
    renderFeed();
    await screen.findByText("Your feed is quiet");
    expect(api.calls("GET /friends")).toHaveLength(0);
  });

  it("on phones, shows live shared streaks as chips under the streak card", async () => {
    wide(false);
    mockApi({
      "GET /feed": empty,
      "GET /friends": () =>
        json(200, [
          { user: JO, since: "2026-12-01T00:00:00Z", friend_streak: streak(0, 2, false, null) },
          { user: SAM, since: "2026-12-01T00:00:00Z", friend_streak: streak(4, 4, true, today) },
        ]),
    });
    renderFeed();
    const strip = await screen.findByTestId("streaks-strip");
    const chips = within(strip).getAllByRole("link").filter((a) => a.getAttribute("href")?.startsWith("/u/"));
    expect(chips.map((a) => a.textContent)).toEqual(["SLSam4 day friend streak"]);
    expect(within(strip).getByRole("link", { name: "All friends" })).toHaveAttribute("href", "/friends");
    expect(screen.queryByTestId("feed-rail")).not.toBeInTheDocument();
  });

  it("on phones, invites a shared streak when none is live", async () => {
    wide(false);
    mockApi({ "GET /feed": empty, "GET /friends": () => json(200, [{ user: JO, since: "2026-12-01T00:00:00Z", friend_streak: streak(0, 2, false, null) }]) });
    renderFeed();
    const strip = await screen.findByTestId("streaks-strip");
    expect(strip).toHaveTextContent("Start a streak together: post on the same day as a friend.");
  });

  it("shows no alert when the rail can't load", async () => {
    wide(true);
    const api = mockApi({ "GET /feed": empty, "GET /friends": () => json(500, {}), "GET /friends/requests": () => json(500, {}) });
    renderFeed();
    await screen.findByText("Your feed is quiet");
    await waitFor(() => expect(api.calls("GET /friends")).toHaveLength(1));
    expect(screen.queryByTestId("feed-rail")).not.toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });
});
