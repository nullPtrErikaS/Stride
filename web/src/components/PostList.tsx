"use client";

import { useCallback, useEffect, useId, useMemo, useRef, type ReactNode } from "react";
import type { Post } from "@/lib/api";
import { groupByDay } from "@/lib/time";
import type { PostList as PostListModel } from "@/lib/use-post-list";
import { useNow } from "@/lib/use-now";
import { PostCard } from "./PostCard";
import { Button, ErrorPanel, Loading, Spinner } from "./ui";

/**
 * Renders a usePostList model: loading, error, empty, the posts grouped under sticky day headers
 * (Today, Yesterday, a weekday, then a date, in the viewer's time zone) and "Load more".
 * After a delete, focus moves to the next post, or to the element `headingId` names (give it tabIndex -1)
 * when there is no next post, so keyboard and screen reader users aren't dropped on <body>.
 */
export function PostList({
  list, viewerId, viewerTz, empty, label, headingId, showAuthor = true, badgeFor, celebrateId = null,
}: {
  list: PostListModel;
  viewerId: number;
  /** The viewer's IANA time zone: day headers and clock times use it. */
  viewerTz: string;
  empty: ReactNode;
  label: string;
  headingId?: string;
  /** Off for a single author's posts (a profile). */
  showAuthor?: boolean;
  /** A milestone chip for a post, if it marks one. */
  badgeFor?: (post: Post) => string | null;
  /** The post that reached a milestone just now, so its card celebrates once. */
  celebrateId?: number | null;
}) {
  const now = useNow();
  const { state, status, remove } = list;
  const prefix = useId();
  // A delete in flight: the post going away and the post after it (null: none, focus the heading).
  const pendingFocus = useRef<{ removed: number; next: number | null } | null>(null);

  const onDelete = useCallback(
    async (post: Post) => {
      const index = state.items.findIndex((p) => p.id === post.id);
      pendingFocus.current = { removed: post.id, next: state.items[index + 1]?.id ?? null };
      try {
        await remove(post);
      } catch (error) {
        pendingFocus.current = null;
        throw error;
      }
    },
    [remove, state.items],
  );

  // Once the deleted post has left the list, move focus so it doesn't fall to <body>.
  useEffect(() => {
    const pending = pendingFocus.current;
    if (!pending || state.items.some((p) => p.id === pending.removed)) return;
    pendingFocus.current = null;
    const next = pending.next === null ? null : document.getElementById(`${prefix}-post-${pending.next}`);
    (next ?? (headingId ? document.getElementById(headingId) : null))?.focus();
  }, [state.items, prefix, headingId]);

  const groups = useMemo(() => groupByDay(state.items, viewerTz, now), [state.items, viewerTz, now]);

  if (status.kind === "loading" && state.items.length === 0) {
    return (
      <Loading label="Loading posts…">
        <div aria-hidden="true" className="flex flex-col gap-2">
          {[0, 1, 2].map((i) => (
            <div key={i} className="flex gap-3 rounded-2xl bg-surface px-5 py-4 ring-1 ring-line/80">
              <div className="size-9 animate-pulse rounded-full bg-line" />
              <div className="flex-1 space-y-2">
                <div className="h-3 w-28 animate-pulse rounded bg-line" />
                <div className="h-4 w-4/5 animate-pulse rounded bg-line/70" />
              </div>
            </div>
          ))}
        </div>
      </Loading>
    );
  }

  if (status.kind === "error" && state.items.length === 0) {
    return <ErrorPanel message={status.error.detail} onRetry={list.retry} />;
  }

  if (state.items.length === 0) return <>{empty}</>;

  const card = (post: Post) => (
    <li key={post.id} className="animate-rise">
      <PostCard
        id={`${prefix}-post-${post.id}`}
        post={post}
        now={now}
        tz={viewerTz}
        mine={post.author.id === viewerId}
        showAuthor={showAuthor}
        badge={badgeFor?.(post) ?? null}
        celebrate={post.id === celebrateId}
        onCheer={list.toggleCheer}
        onDelete={onDelete}
      />
    </li>
  );

  return (
    <div className="flex flex-col gap-4">
      {list.actionError ? (
        <p role="alert" className="rounded-xl bg-danger-soft px-4 py-3 text-sm text-danger">
          {list.actionError}
        </p>
      ) : null}
      {showAuthor ? (
        <div aria-label={label} role="region" className="flex flex-col gap-1">
          {groups.map((group, g) => (
            <section key={`${group.day}-${g}`} aria-labelledby={`${prefix}-day-${g}`}>
              {/* Sticky under the 4rem top bar, so the day stays in view while its posts scroll by. */}
              <h3 id={`${prefix}-day-${g}`} className="sticky top-16 z-10 -mx-1 bg-canvas/90 px-2 py-2 text-[13px] font-semibold text-muted backdrop-blur-md">
                {group.label}
              </h3>
              <ul className="flex flex-col gap-2">{group.items.map(card)}</ul>
            </section>
          ))}
        </div>
      ) : (
        // One author: no day headers (a header per post is noise); each post's stamp carries its day.
        <ul aria-label={label} className="mt-2 flex flex-col gap-2">
          {state.items.map(card)}
        </ul>
      )}
      {list.moreError ? (
        <p role="alert" className="text-center text-sm text-danger">
          {list.moreError}
        </p>
      ) : null}
      {state.nextCursor ? (
        <Button variant="secondary" className="self-center" disabled={list.loadingMore} onClick={() => void list.loadMore()}>
          {list.loadingMore ? <Spinner /> : null}
          {list.loadingMore ? "Loading…" : "Load more"}
        </Button>
      ) : (
        <p className="text-center text-xs text-muted">You&apos;re all caught up.</p>
      )}
    </div>
  );
}
