"use client";

import { useCallback, useEffect, useId, useState, type ReactNode } from "react";
import type { Post } from "@/lib/api";
import type { PostList as PostListModel } from "@/lib/use-post-list";
import { useNow } from "@/lib/use-now";
import { PostCard } from "./PostCard";
import { Button, ErrorPanel, Loading, Spinner } from "./ui";

/**
 * Renders a usePostList model: loading, error, empty, the posts and "Load more".
 * After a delete, focus moves to the next post, or to the element `headingId` names (give it tabIndex -1)
 * when there is no next post, so keyboard and screen reader users aren't dropped on <body>.
 */
export function PostList({
  list, viewerId, empty, label, headingId,
}: { list: PostListModel; viewerId: number; empty: ReactNode; label: string; headingId?: string }) {
  const now = useNow();
  const { state, status, remove } = list;
  const prefix = useId();
  // Where focus goes once the deleted post has left the list: a post id, or null for the heading.
  const [focusNext, setFocusNext] = useState<{ id: number | null } | null>(null);

  const onDelete = useCallback(
    async (post: Post) => {
      const index = state.items.findIndex((p) => p.id === post.id);
      const next = index >= 0 ? state.items[index + 1] : undefined;
      await remove(post);
      setFocusNext({ id: next?.id ?? null });
    },
    [remove, state.items],
  );

  useEffect(() => {
    if (!focusNext) return;
    const target = (focusNext.id !== null && document.getElementById(`${prefix}-post-${focusNext.id}`)) || (headingId ? document.getElementById(headingId) : null);
    target?.focus();
    setFocusNext(null);
  }, [focusNext, prefix, headingId, state.items]);

  if (status.kind === "loading" && state.items.length === 0) {
    return (
      <Loading label="Loading posts…">
        <div aria-hidden="true" className="divide-y divide-line overflow-hidden rounded-2xl border border-line bg-surface">
          {[0, 1, 2].map((i) => (
            <div key={i} className="flex gap-3 px-5 py-5">
              <div className="size-10 animate-pulse rounded-full bg-line" />
              <div className="flex-1 space-y-2">
                <div className="h-3.5 w-32 animate-pulse rounded bg-line" />
                <div className="h-3.5 w-4/5 animate-pulse rounded bg-line/70" />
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

  return (
    <div className="flex flex-col gap-4">
      {list.actionError ? (
        <p role="alert" className="rounded-xl bg-danger-soft px-4 py-3 text-sm text-danger">
          {list.actionError}
        </p>
      ) : null}
      <ul aria-label={label} className="divide-y divide-line overflow-hidden rounded-2xl border border-line bg-surface shadow-card">
        {state.items.map((post) => (
          <li key={post.id} className="animate-rise">
            <PostCard id={`${prefix}-post-${post.id}`} post={post} now={now} mine={post.author.id === viewerId} onCheer={list.toggleCheer} onDelete={onDelete} />
          </li>
        ))}
      </ul>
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
