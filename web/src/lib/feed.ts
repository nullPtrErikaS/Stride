/**
 * The post list store shared by the feed and profile pages.
 *
 * Every function is pure and returns the same reference when nothing changed, so React can skip work.
 * Order is always created_at desc, then id desc, and a post id appears at most once. Live updates (W1d)
 * push items in through `upsertPost` / `removePost` / `setCheer`, the same as the UI does.
 */
import type { Post, PostPage } from "./api";

export type FeedState = {
  readonly items: readonly Post[];
  readonly nextCursor: string | null;
  /** True once the first page has arrived. */
  readonly loaded: boolean;
};

export const EMPTY_FEED: FeedState = { items: [], nextCursor: null, loaded: false };

export type FeedAction =
  | { type: "page"; page: PostPage; replace?: boolean }
  | { type: "upsert"; post: Post }
  | { type: "remove"; id: number }
  /** `cheered` may be left out for a count-only update (a live event), keeping my own flag. */
  | { type: "cheer"; id: number; cheered?: boolean; count?: number }
  /** The POST answer for an optimistic post: swap the temp copy for the saved one. */
  | { type: "settle"; tempId: number; post: Post }
  /** A post.created event from the live feed. */
  | { type: "live"; post: Post; viewerId: number }
  /** Posts fetched to catch up (e.g. after reconnecting); the cursor stays as it is. */
  | { type: "merge"; posts: readonly Post[] }
  | { type: "reset" };

function instant(post: Post): number {
  const t = Date.parse(post.created_at);
  return Number.isNaN(t) ? 0 : t;
}

/** Sort comparator: newest first, ties broken by higher id first. */
export function comparePosts(a: Post, b: Post): number {
  return instant(b) - instant(a) || b.id - a.id;
}

/** Insert or replace many posts (later copies of an id win), keeping order. */
export function upsertPosts(items: readonly Post[], posts: readonly Post[]): readonly Post[] {
  if (posts.length === 0) return items;
  const byId = new Map<number, Post>();
  for (const p of items) byId.set(p.id, p);
  for (const p of posts) byId.set(p.id, p);
  return [...byId.values()].sort(comparePosts);
}

/** Insert a post, or replace the copy with the same id, keeping order. */
export function upsertPost(items: readonly Post[], post: Post): readonly Post[] {
  return upsertPosts(items, [post]);
}

export function removePost(items: readonly Post[], id: number): readonly Post[] {
  return items.some((p) => p.id === id) ? items.filter((p) => p.id !== id) : items;
}

/**
 * Set whether I cheered a post. With no `count`, the count moves by one when the flag flips
 * (the optimistic case); with a `count`, that number is used as-is (the server's answer).
 * With no `cheered`, my own flag is kept and only the count changes (a live update).
 */
export function setCheer(items: readonly Post[], id: number, cheered: boolean | undefined, count?: number): readonly Post[] {
  let changed = false;
  const next = items.map((p) => {
    if (p.id !== id) return p;
    const flag = cheered ?? p.cheered_by_me;
    const flips = p.cheered_by_me !== flag;
    const cheer_count = count ?? (flips ? Math.max(0, p.cheer_count + (cheered ? 1 : -1)) : p.cheer_count);
    if (!flips && cheer_count === p.cheer_count) return p;
    changed = true;
    return { ...p, cheered_by_me: flag, cheer_count };
  });
  return changed ? next : items;
}

/** Optimistic posts carry negative ids until the server answers. */
export const isTemp = (post: Post) => post.id < 0;

/** Replace the optimistic post `tempId` with the saved post (which may already be in the list). */
export function settlePost(items: readonly Post[], tempId: number, post: Post): readonly Post[] {
  return upsertPost(removePost(items, tempId), post);
}

/**
 * Add a post that arrived over the live feed. If it is mine and a pending post of mine with the same
 * text is still waiting on its POST, the live copy takes that one's place, so it never shows twice.
 */
export function upsertLivePost(items: readonly Post[], post: Post, viewerId: number): readonly Post[] {
  if (post.author.id === viewerId && !items.some((p) => p.id === post.id)) {
    // Oldest pending match first: optimistic ids count down, so the largest temp id is the oldest.
    const temp = items
      .filter((p) => isTemp(p) && p.author.id === viewerId && p.text === post.text)
      .reduce<Post | null>((best, p) => (best === null || p.id > best.id ? p : best), null);
    if (temp) return settlePost(items, temp.id, post);
  }
  return upsertPost(items, post);
}

/** Add a page from the API (or replace everything with it, for a refresh). */
export function appendPage(state: FeedState, page: PostPage, replace = false): FeedState {
  return { items: upsertPosts(replace ? [] : state.items, page.items), nextCursor: page.next_cursor, loaded: true };
}

function withItems(state: FeedState, items: readonly Post[]): FeedState {
  return items === state.items ? state : { ...state, items };
}

export function feedReducer(state: FeedState, action: FeedAction): FeedState {
  switch (action.type) {
    case "page":
      return appendPage(state, action.page, action.replace);
    case "upsert":
      return withItems(state, upsertPost(state.items, action.post));
    case "remove":
      return withItems(state, removePost(state.items, action.id));
    case "cheer":
      return withItems(state, setCheer(state.items, action.id, action.cheered, action.count));
    case "settle":
      return withItems(state, settlePost(state.items, action.tempId, action.post));
    case "live":
      return withItems(state, upsertLivePost(state.items, action.post, action.viewerId));
    case "merge":
      return withItems(state, upsertPosts(state.items, action.posts));
    case "reset":
      return EMPTY_FEED;
  }
}
