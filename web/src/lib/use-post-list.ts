"use client";

import { useCallback, useEffect, useReducer, useRef, useState } from "react";
import { ApiError, cheerPost, deletePost, uncheerPost, type Post, type PostPage } from "./api";
import { EMPTY_FEED, feedReducer } from "./feed";

export type PageLoader = (cursor: string | null, signal?: AbortSignal) => Promise<PostPage>;

export type PostListOptions = {
  /** Called after one of my posts is deleted (or found already gone), e.g. to re-read my streak. */
  onRemoved?: (post: Post) => void;
};

type Status = { kind: "loading" } | { kind: "ready" } | { kind: "error"; error: ApiError };

function asApiError(error: unknown, fallback: string): ApiError {
  return error instanceof ApiError ? error : new ApiError(0, fallback);
}

/**
 * A paged, live-updatable list of posts (feed or a profile). It loads once on mount; to show a
 * different list, remount the component (give it a React `key`). Cheers are optimistic and roll back on error.
 */
export function usePostList(load: PageLoader, options: PostListOptions = {}) {
  const [state, dispatch] = useReducer(feedReducer, EMPTY_FEED);
  const [status, setStatus] = useState<Status>({ kind: "loading" });
  const [moreError, setMoreError] = useState<string | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const loadRef = useRef(load);
  const onRemovedRef = useRef(options.onRemoved);
  const cheering = useRef(new Set<number>());

  useEffect(() => {
    loadRef.current = load;
    onRemovedRef.current = options.onRemoved;
  }, [load, options.onRemoved]);

  useEffect(() => {
    const controller = new AbortController();
    loadRef
      .current(null, controller.signal)
      .then((page) => {
        dispatch({ type: "page", page, replace: true });
        setStatus({ kind: "ready" });
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted) return;
        setStatus({ kind: "error", error: asApiError(error, "Couldn't load posts.") });
      });
    return () => controller.abort();
  }, [attempt]);

  const retry = useCallback(() => {
    setStatus({ kind: "loading" });
    setMoreError(null);
    setAttempt((n) => n + 1);
  }, []);

  const loadMore = useCallback(async () => {
    if (!state.nextCursor || loadingMore) return;
    setLoadingMore(true);
    setMoreError(null);
    try {
      const page = await loadRef.current(state.nextCursor);
      dispatch({ type: "page", page });
    } catch (error) {
      setMoreError(asApiError(error, "Couldn't load more posts.").detail);
    } finally {
      setLoadingMore(false);
    }
  }, [state.nextCursor, loadingMore]);

  const toggleCheer = useCallback(async (post: Post) => {
    if (cheering.current.has(post.id)) return;
    cheering.current.add(post.id);
    const next = !post.cheered_by_me;
    setActionError(null);
    dispatch({ type: "cheer", id: post.id, cheered: next });
    try {
      const fresh = await (next ? cheerPost(post.id) : uncheerPost(post.id));
      dispatch({ type: "cheer", id: post.id, cheered: fresh.cheered_by_me, count: fresh.cheer_count });
    } catch (error) {
      dispatch({ type: "cheer", id: post.id, cheered: post.cheered_by_me, count: post.cheer_count });
      setActionError(next ? "Couldn't send that cheer. Try again." : "Couldn't remove that cheer. Try again.");
      if (error instanceof ApiError && error.status === 404) dispatch({ type: "remove", id: post.id });
    } finally {
      cheering.current.delete(post.id);
    }
  }, []);

  const remove = useCallback(async (post: Post) => {
    setActionError(null);
    try {
      await deletePost(post.id);
      dispatch({ type: "remove", id: post.id });
      onRemovedRef.current?.(post);
    } catch (error) {
      if (error instanceof ApiError && error.status === 404) {
        dispatch({ type: "remove", id: post.id }); // already gone
        onRemovedRef.current?.(post);
        return;
      }
      setActionError(asApiError(error, "Couldn't delete that post.").detail);
      throw error;
    }
  }, []);

  return { state, status, dispatch, retry, loadMore, loadingMore, moreError, toggleCheer, remove, actionError, setActionError };
}

export type PostList = ReturnType<typeof usePostList>;
