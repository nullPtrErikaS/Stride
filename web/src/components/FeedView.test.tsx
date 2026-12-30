import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { setToken } from "@/lib/auth";
import { todayIn } from "@/lib/streak";
import { deferred, json, makePost, makeUser, mockApi, streak } from "@/test/api-mock";
import { TestSession } from "@/test/session";
import { FeedView } from "./FeedView";

vi.mock("next/navigation", async () => (await import("@/test/next-navigation")).navigationModule());

const today = todayIn("UTC");
const yesterday = todayIn("UTC", new Date(Date.now() - 86_400_000));
const me = makeUser({ streak: streak(4, 9, true, yesterday) });
const mine = (extra = {}) => makePost({ author: { id: 1, username: "maya", display_name: "Maya" }, ...extra });

beforeEach(() => setToken("tok", 3600));

function renderFeed(user = me) {
  return render(
    <TestSession user={user}>
      <FeedView />
    </TestSession>,
  );
}

const box = () => screen.getByLabelText("What did you get done today?");

/** Delete now sits behind each own post's ⋯ menu: open it and pick "Delete post". */
async function chooseDelete(u: ReturnType<typeof userEvent.setup>, index = 0) {
  await u.click((await screen.findAllByRole("button", { name: "Post options" }))[index]!);
  await u.click(screen.getByRole("menuitem", { name: "Delete post" }));
}

describe("streak card", () => {
  it("shows the count, the longest, and a nudge when the streak would break today", async () => {
    mockApi({ "GET /feed": () => json(200, { items: [], next_cursor: null }) });
    renderFeed();
    const hero = screen.getByRole("region", { name: "Your streak" });
    expect(within(hero).getByText("4")).toBeInTheDocument();
    expect(within(hero).getByText("Longest 9")).toBeInTheDocument();
    // Phones get the same streak as one row in the composer card, with a short nudge.
    const compact = screen.getByTestId("streak-compact");
    expect(within(compact).getByText("4")).toBeInTheDocument();
    expect(within(compact).getByTestId("compact-note")).toHaveTextContent("Post today to keep it");
    expect(screen.getByTestId("streak-note")).toHaveTextContent("Post today to keep your 4-day streak");
    expect(await screen.findByText("Your feed is quiet")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Find friends" })).toHaveAttribute("href", "/friends");
  });
});

describe("feed list", () => {
  it("shows a status while loading, then posts with author, time and text", async () => {
    const page = deferred<Response>();
    mockApi({ "GET /feed": () => page.promise });
    renderFeed();
    expect(screen.getByText("Loading posts…").closest("[role=status]")).not.toBeNull();
    page.resolve(json(200, { items: [makePost({ id: 1, text: "Ran 5k", created_at: new Date(Date.now() - 3 * 3_600_000 - 60_000).toISOString() })], next_cursor: null }));
    const item = await screen.findByRole("article");
    expect(within(item).getByRole("link", { name: "Sam Lee" })).toHaveAttribute("href", "/u/sam");
    expect(within(item).getByText("3h")).toBeInTheDocument();
    expect(within(item).getByText("Ran 5k")).toBeInTheDocument();
    expect(screen.getByText("You're all caught up.")).toBeInTheDocument();
  });

  it("offers Retry when the feed fails", async () => {
    const api = mockApi({ "GET /feed": [() => json(500, {}), () => json(200, { items: [makePost({ text: "Back" })], next_cursor: null })] });
    renderFeed();
    expect(await screen.findByRole("alert")).toHaveTextContent(/went wrong/i);
    await userEvent.setup().click(screen.getByRole("button", { name: "Retry" }));
    expect(await screen.findByText("Back")).toBeInTheDocument();
    expect(api.calls("GET /feed")).toHaveLength(2);
  });

  it("loads more with next_cursor and dedupes overlap", async () => {
    const api = mockApi({
      "GET /feed": [
        () => json(200, { items: [makePost({ id: 3, created_at: "2026-12-30T12:00:00Z" }), makePost({ id: 2, created_at: "2026-12-30T11:00:00Z" })], next_cursor: "c1" }),
        () => json(200, { items: [makePost({ id: 2, created_at: "2026-12-30T11:00:00Z" }), makePost({ id: 1, created_at: "2026-12-30T10:00:00Z" })], next_cursor: null }),
      ],
    });
    renderFeed();
    await screen.findByText("Post 3");
    await userEvent.setup().click(screen.getByRole("button", { name: "Load more" }));
    await screen.findByText("Post 1");
    expect(screen.getAllByRole("article").map((a) => within(a).getByText(/^Post \d$/).textContent)).toEqual(["Post 3", "Post 2", "Post 1"]);
    expect(api.calls("GET /feed")[1]![0]).toContain("cursor=c1");
    expect(screen.queryByRole("button", { name: "Load more" })).not.toBeInTheDocument();
  });

  it("shows an error when loading more fails and keeps the button", async () => {
    mockApi({ "GET /feed": [() => json(200, { items: [makePost()], next_cursor: "c1" }), () => Promise.reject(new TypeError("offline"))] });
    renderFeed();
    await userEvent.setup().click(await screen.findByRole("button", { name: "Load more" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(/can't reach stride/i);
    expect(screen.getByRole("button", { name: "Load more" })).toBeEnabled();
  });
});

describe("composer", () => {
  it("counts characters live and blocks posts over 280 or empty", async () => {
    mockApi({ "GET /feed": () => json(200, { items: [], next_cursor: null }) });
    renderFeed();
    const post = screen.getByRole("button", { name: "Post" });
    expect(screen.getByTestId("post-counter")).toHaveTextContent("0/280");
    expect(post).toBeDisabled();
    await userEvent.setup().type(box(), "Hi 👋");
    expect(screen.getByTestId("post-counter")).toHaveTextContent("4/280");
    expect(post).toBeEnabled();
    fireEvent.change(box(), { target: { value: "x".repeat(281) } });
    expect(screen.getByTestId("post-counter")).toHaveTextContent("281/280");
    expect(box()).toHaveAttribute("aria-invalid", "true");
    expect(post).toBeDisabled();
    fireEvent.change(box(), { target: { value: "   " } });
    expect(post).toBeDisabled();
  });

  it("inserts the post optimistically, then swaps in the saved one and updates the streak", async () => {
    const save = deferred<Response>();
    const api = mockApi({ "GET /feed": () => json(200, { items: [makePost({ id: 5, created_at: "2026-12-29T10:00:00Z" })], next_cursor: null }), "POST /posts": () => save.promise });
    renderFeed();
    await screen.findByText("Post 5");
    const u = userEvent.setup();
    await u.type(box(), "  Shipped the feed  ");
    await u.keyboard("{Control>}{Enter}{/Control}");

    expect(screen.getByRole("button", { name: "Posting…" })).toBeDisabled();
    const first = screen.getAllByRole("article")[0]!;
    expect(within(first).getByText("Shipped the feed")).toBeInTheDocument();
    expect(within(first).getByText("Posting…")).toBeInTheDocument();
    expect(JSON.parse(api.calls("POST /posts")[0]![1]!.body as string)).toEqual({ text: "Shipped the feed" });

    await act(async () => save.resolve(json(201, mine({ id: 77, text: "Shipped the feed", created_at: new Date().toISOString(), local_date: today }))));
    // Today is in now, so the composer folds to "Today's in · Add another", which takes focus.
    await waitFor(() => expect(screen.getByRole("button", { name: "Add another" })).toHaveFocus());
    expect(screen.queryByLabelText("What did you get done today?")).not.toBeInTheDocument();
    expect(screen.getAllByRole("article")).toHaveLength(2);
    expect(within(screen.getAllByRole("article")[0]!).queryByText("Posting…")).not.toBeInTheDocument();
    expect(within(screen.getByRole("region", { name: "Your streak" })).getByText("5")).toBeInTheDocument();
    expect(screen.getByTestId("streak-note")).toHaveTextContent("Today's in.");
    // Folded on phones: the one-row streak stands in for "Today's in".
    expect(within(screen.getByTestId("composer-done")).getByTestId("compact-note")).toHaveTextContent("Today's in");
  });

  it("rolls back on error and keeps the text", async () => {
    mockApi({ "GET /feed": () => json(200, { items: [], next_cursor: null }), "POST /posts": () => json(422, { detail: [{ loc: ["body", "text"], msg: "Too long" }] }) });
    renderFeed();
    await screen.findByText("Your feed is quiet");
    const u = userEvent.setup();
    await u.type(box(), "Will fail");
    await u.click(screen.getByRole("button", { name: "Post" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Text: Too long");
    expect(screen.queryByRole("article")).not.toBeInTheDocument();
    expect(box()).toHaveValue("Will fail");
    expect(within(screen.getByRole("region", { name: "Your streak" })).getByText("4")).toBeInTheDocument();
  });

  it("submits with Cmd+Enter too, and not with plain Enter", async () => {
    const api = mockApi({ "GET /feed": () => json(200, { items: [], next_cursor: null }), "POST /posts": () => json(201, mine({ text: "x" })) });
    renderFeed();
    const u = userEvent.setup();
    await u.type(box(), "x{Enter}");
    expect(api.calls("POST /posts")).toHaveLength(0);
    await u.keyboard("{Meta>}{Enter}{/Meta}");
    await waitFor(() => expect(api.calls("POST /posts")).toHaveLength(1));
  });
});

describe("cheers", () => {
  it("toggles optimistically with aria-pressed and the server count", async () => {
    const save = deferred<Response>();
    mockApi({
      "GET /feed": () => json(200, { items: [makePost({ id: 9, cheer_count: 2 })], next_cursor: null }),
      "POST /posts/9/cheer": () => save.promise,
      "DELETE /posts/9/cheer": () => json(200, makePost({ id: 9, cheer_count: 2, cheered_by_me: false })),
    });
    renderFeed();
    const u = userEvent.setup();
    const button = await screen.findByRole("button", { name: /^Cheer/ });
    expect(button).toHaveAttribute("aria-pressed", "false");
    await u.click(button);
    expect(button).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByTestId("cheer-count")).toHaveTextContent("3");
    await u.click(button); // ignored while the first is in flight
    await act(async () => save.resolve(json(200, makePost({ id: 9, cheer_count: 5, cheered_by_me: true }))));
    expect(screen.getByTestId("cheer-count")).toHaveTextContent("5");
    await u.click(button);
    await waitFor(() => expect(button).toHaveAttribute("aria-pressed", "false"));
    expect(screen.getByTestId("cheer-count")).toHaveTextContent("2");
  });

  it("rolls back when the cheer fails", async () => {
    mockApi({
      "GET /feed": () => json(200, { items: [makePost({ id: 9, cheer_count: 2 })], next_cursor: null }),
      "POST /posts/9/cheer": () => json(500, {}),
    });
    renderFeed();
    const button = await screen.findByRole("button", { name: /^Cheer/ });
    await userEvent.setup().click(button);
    expect(await screen.findByRole("alert")).toHaveTextContent("Couldn't send that cheer.");
    expect(button).toHaveAttribute("aria-pressed", "false");
    expect(screen.getByTestId("cheer-count")).toHaveTextContent("2");
  });

  it("drops a post that is gone (404) and reports uncheer failures", async () => {
    mockApi({
      "GET /feed": () => json(200, { items: [makePost({ id: 9 }), makePost({ id: 8, cheered_by_me: true, cheer_count: 1, created_at: "2026-12-29T10:00:00Z" })], next_cursor: null }),
      "POST /posts/9/cheer": () => json(404, { detail: "Post not found" }),
      "DELETE /posts/8/cheer": () => json(500, {}),
    });
    renderFeed();
    const u = userEvent.setup();
    await screen.findByText("Post 9");
    await u.click(screen.getAllByRole("button", { name: /^Cheer/ })[0]!);
    await waitFor(() => expect(screen.queryByText("Post 9")).not.toBeInTheDocument());
    await u.click(screen.getByRole("button", { name: /^Cheer/ }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Couldn't remove that cheer.");
    expect(screen.getByRole("button", { name: /^Cheer/ })).toHaveAttribute("aria-pressed", "true");
  });
});

describe("delete", () => {
  it("asks first, then deletes my post", async () => {
    const api = mockApi({
      "GET /feed": () => json(200, { items: [mine({ id: 4, text: "Mine" }), makePost({ id: 3, text: "Theirs", created_at: "2026-12-29T10:00:00Z" })], next_cursor: null }),
      "DELETE /posts/4": () => json(204),
    });
    renderFeed();
    const u = userEvent.setup();
    await screen.findByText("Mine");
    expect(screen.getAllByRole("button", { name: "Post options" })).toHaveLength(1);
    await chooseDelete(u);
    expect(screen.getByRole("group", { name: "Delete this post?" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Delete" })).toHaveFocus();
    await u.click(screen.getByRole("button", { name: "Keep" }));
    expect(api.calls("DELETE /posts/4")).toHaveLength(0);
    expect(screen.getByRole("button", { name: "Post options" })).toHaveFocus();
    await chooseDelete(u);
    await u.keyboard("{Escape}");
    expect(screen.queryByRole("group")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Post options" })).toHaveFocus();
    await chooseDelete(u);
    await u.click(screen.getByRole("button", { name: "Delete" }));
    await waitFor(() => expect(screen.queryByText("Mine")).not.toBeInTheDocument());
    expect(screen.getByText("Theirs")).toBeInTheDocument();
  });

  it("keeps the post and says so when delete fails", async () => {
    mockApi({ "GET /feed": () => json(200, { items: [mine({ id: 4, text: "Mine" })], next_cursor: null }), "DELETE /posts/4": () => json(500, {}) });
    renderFeed();
    const u = userEvent.setup();
    await chooseDelete(u);
    await u.click(screen.getByRole("button", { name: "Delete" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(/went wrong/i);
    expect(screen.getByText("Mine")).toBeInTheDocument();
  });

  it("re-reads my streak after I delete my post (today's post gone, streak back to 0)", async () => {
    const posted = makeUser({ streak: streak(1, 9, true, today) });
    const api = mockApi({
      "GET /feed": () => json(200, { items: [mine({ id: 4, text: "Mine", created_at: new Date().toISOString(), local_date: today })], next_cursor: null }),
      "DELETE /posts/4": () => json(204),
      "GET /me": () => json(200, makeUser({ streak: streak(0, 9, false, null) })),
    });
    renderFeed(posted);
    const u = userEvent.setup();
    await screen.findByText("Mine");
    expect(screen.getByTestId("streak-note")).toHaveTextContent("Today's in. Your streak is safe.");
    await chooseDelete(u);
    await u.click(screen.getByRole("button", { name: "Delete" }));
    await waitFor(() => expect(screen.getByTestId("streak-note")).toHaveTextContent("Post today to start a new streak"));
    expect(api.calls("GET /me")).toHaveLength(1);
  });

  it("does not re-read the streak when delete fails", async () => {
    const api = mockApi({ "GET /feed": () => json(200, { items: [mine({ id: 4, text: "Mine" })], next_cursor: null }), "DELETE /posts/4": () => json(500, {}) });
    renderFeed();
    const u = userEvent.setup();
    await chooseDelete(u);
    await u.click(screen.getByRole("button", { name: "Delete" }));
    await screen.findByRole("alert");
    expect(api.calls("GET /me")).toHaveLength(0);
  });

  it("moves focus to the next post after a delete, or to the list heading when none is left", async () => {
    mockApi({
      "GET /feed": () =>
        json(200, { items: [mine({ id: 4, text: "First", created_at: "2026-12-30T12:00:00Z" }), mine({ id: 3, text: "Second", created_at: "2026-12-30T11:00:00Z" })], next_cursor: null }),
      "DELETE /posts/4": () => json(204),
      "DELETE /posts/3": () => json(204),
      "GET /me": () => json(200, makeUser()),
    });
    renderFeed();
    const u = userEvent.setup();
    await screen.findByText("First");
    await chooseDelete(u, 0);
    await u.click(screen.getByRole("button", { name: "Delete" }));
    await waitFor(() => expect(screen.queryByText("First")).not.toBeInTheDocument());
    await waitFor(() => expect(screen.getByRole("article")).toHaveFocus());
    expect(within(screen.getByRole("article")).getByText("Second")).toBeInTheDocument();
    await chooseDelete(u);
    await u.click(screen.getByRole("button", { name: "Delete" }));
    await screen.findByText("Your feed is quiet");
    await waitFor(() => expect(screen.getByRole("heading", { name: "From you and your friends" })).toHaveFocus());
  });
});
