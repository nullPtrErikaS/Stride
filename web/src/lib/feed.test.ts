import { describe, expect, it } from "vitest";
import type { Post } from "./api";
import { appendPage, comparePosts, EMPTY_FEED, feedReducer, removePost, setCheer, settlePost, upsertLivePost, upsertPost, upsertPosts } from "./feed";

function post(id: number, created_at: string, extra: Partial<Post> = {}): Post {
  return {
    id, created_at, text: `post ${id}`, local_date: created_at.slice(0, 10), cheer_count: 0, cheered_by_me: false,
    author: { id: 1, username: "maya", display_name: "Maya" }, ...extra,
  };
}

const ids = (items: readonly Post[]) => items.map((p) => p.id);

describe("comparePosts", () => {
  it("orders by created_at desc, then id desc", () => {
    const a = post(1, "2026-12-30T10:00:00Z");
    const b = post(2, "2026-12-30T10:00:00Z");
    const c = post(3, "2026-12-30T09:00:00Z");
    expect([c, a, b].sort(comparePosts).map((p) => p.id)).toEqual([2, 1, 3]);
  });

  it("compares instants, not strings", () => {
    const utc = post(1, "2026-12-30T10:00:00Z");
    const offset = post(2, "2026-12-30T09:30:00-01:00"); // 10:30Z
    expect([utc, offset].sort(comparePosts).map((p) => p.id)).toEqual([2, 1]);
  });
});

describe("upsertPost", () => {
  it("inserts into order and returns a new array", () => {
    const items = [post(3, "2026-12-30T12:00:00Z"), post(1, "2026-12-30T08:00:00Z")];
    const next = upsertPost(items, post(2, "2026-12-30T10:00:00Z"));
    expect(ids(next)).toEqual([3, 2, 1]);
    expect(ids(items)).toEqual([3, 1]);
  });

  it("dedupes by id, replacing the old copy", () => {
    const items = [post(2, "2026-12-30T10:00:00Z"), post(1, "2026-12-30T08:00:00Z")];
    const next = upsertPost(items, post(2, "2026-12-30T10:00:00Z", { cheer_count: 4 }));
    expect(ids(next)).toEqual([2, 1]);
    expect(next[0]!.cheer_count).toBe(4);
  });

  it("upsertPosts merges a batch with duplicates inside it", () => {
    const items = [post(5, "2026-12-30T15:00:00Z")];
    const next = upsertPosts(items, [post(4, "2026-12-30T14:00:00Z"), post(5, "2026-12-30T15:00:00Z", { text: "new" }), post(4, "2026-12-30T14:00:00Z")]);
    expect(ids(next)).toEqual([5, 4]);
    expect(next[0]!.text).toBe("new");
    expect(upsertPosts(items, [])).toBe(items);
  });
});

describe("removePost", () => {
  it("drops the post, and returns the same array when it isn't there", () => {
    const items = [post(2, "2026-12-30T10:00:00Z"), post(1, "2026-12-30T08:00:00Z")];
    expect(ids(removePost(items, 2))).toEqual([1]);
    expect(removePost(items, 99)).toBe(items);
  });
});

describe("setCheer", () => {
  const items = [post(1, "2026-12-30T08:00:00Z", { cheer_count: 2 })];

  it("toggles on and off, adjusting the count by one", () => {
    const on = setCheer(items, 1, true);
    expect(on[0]).toMatchObject({ cheered_by_me: true, cheer_count: 3 });
    const off = setCheer(on, 1, false);
    expect(off[0]).toMatchObject({ cheered_by_me: false, cheer_count: 2 });
  });

  it("is idempotent and never goes below zero", () => {
    expect(setCheer(items, 1, false)).toBe(items);
    const zero = [post(1, "2026-12-30T08:00:00Z", { cheered_by_me: true, cheer_count: 0 })];
    expect(setCheer(zero, 1, false)[0]!.cheer_count).toBe(0);
  });

  it("uses an explicit count when given, and ignores unknown ids", () => {
    expect(setCheer(items, 1, true, 10)[0]!.cheer_count).toBe(10);
    expect(setCheer(items, 1, false, 7)[0]).toMatchObject({ cheered_by_me: false, cheer_count: 7 });
    expect(setCheer(items, 42, true)).toBe(items);
  });
});

describe("appendPage and feedReducer", () => {
  it("appends a page, dedupes overlap, and keeps the cursor", () => {
    const first = appendPage(EMPTY_FEED, { items: [post(3, "2026-12-30T12:00:00Z"), post(2, "2026-12-30T11:00:00Z")], next_cursor: "c1" });
    expect(first).toMatchObject({ nextCursor: "c1", loaded: true });
    const second = appendPage(first, { items: [post(2, "2026-12-30T11:00:00Z"), post(1, "2026-12-30T10:00:00Z")], next_cursor: null });
    expect(ids(second.items)).toEqual([3, 2, 1]);
    expect(second.nextCursor).toBeNull();
  });

  it("handles every action", () => {
    let state = feedReducer(EMPTY_FEED, { type: "page", page: { items: [post(1, "2026-12-30T10:00:00Z")], next_cursor: "x" } });
    state = feedReducer(state, { type: "upsert", post: post(2, "2026-12-30T11:00:00Z") });
    expect(ids(state.items)).toEqual([2, 1]);
    state = feedReducer(state, { type: "cheer", id: 1, cheered: true });
    expect(state.items[1]!.cheered_by_me).toBe(true);
    state = feedReducer(state, { type: "remove", id: 2 });
    expect(ids(state.items)).toEqual([1]);
    state = feedReducer(state, { type: "reset" });
    expect(state).toEqual(EMPTY_FEED);
    state = feedReducer(state, { type: "page", page: { items: [post(9, "2026-12-30T10:00:00Z")], next_cursor: null }, replace: true });
    expect(ids(state.items)).toEqual([9]);
  });

  it("returns the same state when an action changes nothing", () => {
    const state = appendPage(EMPTY_FEED, { items: [post(1, "2026-12-30T10:00:00Z")], next_cursor: null });
    expect(feedReducer(state, { type: "remove", id: 5 })).toBe(state);
    expect(feedReducer(state, { type: "cheer", id: 5, cheered: true })).toBe(state);
  });
});

describe("count-only cheer updates (live)", () => {
  it("keeps my own cheered flag when only the count is given", () => {
    const items = [post(1, "2026-12-30T10:00:00Z", { cheered_by_me: true, cheer_count: 1 })];
    const next = setCheer(items, 1, undefined, 4);
    expect(next[0]).toMatchObject({ cheered_by_me: true, cheer_count: 4 });
    expect(setCheer(next, 1, undefined, 4)).toBe(next);
    const state = feedReducer({ ...EMPTY_FEED, items }, { type: "cheer", id: 1, count: 2 });
    expect(state.items[0]).toMatchObject({ cheered_by_me: true, cheer_count: 2 });
  });

  it("with neither flag nor count, changes nothing", () => {
    const items = [post(1, "2026-12-30T10:00:00Z", { cheer_count: 3 })];
    expect(setCheer(items, 1, undefined)).toBe(items);
  });
});

describe("temp/real dedupe", () => {
  const temp = post(-1, "2026-12-30T12:00:00Z", { text: "Shipped" });
  const real = post(77, "2026-12-30T12:00:01Z", { text: "Shipped" });
  const other = post(5, "2026-12-30T09:00:00Z");

  it("settlePost swaps the temp for the saved post, once", () => {
    const items = [temp, other];
    expect(ids(settlePost(items, -1, real))).toEqual([77, 5]);
    // The live copy already arrived: settling still leaves one copy.
    expect(ids(settlePost([real, temp, other], -1, real))).toEqual([77, 5]);
    expect(feedReducer({ ...EMPTY_FEED, items }, { type: "settle", tempId: -1, post: real }).items.map((p) => p.id)).toEqual([77, 5]);
  });

  it("a live copy of my own post replaces my matching pending post", () => {
    expect(ids(upsertLivePost([temp, other], real, 1))).toEqual([77, 5]);
    // Then the POST answer settles without a duplicate.
    expect(ids(settlePost(upsertLivePost([temp, other], real, 1), -1, real))).toEqual([77, 5]);
  });

  it("leaves pending posts alone for other authors or other text", () => {
    const friend = post(80, "2026-12-30T12:00:02Z", { text: "Shipped", author: { id: 2, username: "sam", display_name: "Sam" } });
    expect(ids(upsertLivePost([temp], friend, 1))).toEqual([80, -1]);
    const different = post(81, "2026-12-30T12:00:02Z", { text: "Something else" });
    expect(ids(upsertLivePost([temp], different, 1))).toEqual([81, -1]);
  });

  it("a repeat live event is a no-op upsert and keeps order", () => {
    const items = upsertLivePost([other], real, 1);
    expect(ids(upsertLivePost(items, real, 1))).toEqual([77, 5]);
    const state = feedReducer({ ...EMPTY_FEED, items: [temp] }, { type: "live", post: real, viewerId: 1 });
    expect(ids(state.items)).toEqual([77]);
  });

  it("merge adds posts without touching the cursor", () => {
    const state = { items: [other], nextCursor: "c1", loaded: true };
    const next = feedReducer(state, { type: "merge", posts: [real, other] });
    expect(ids(next.items)).toEqual([77, 5]);
    expect(next.nextCursor).toBe("c1");
    expect(feedReducer(state, { type: "merge", posts: [] })).toBe(state);
  });
});
