"use client";

import { useEffect, useRef, useState, type Dispatch } from "react";
import type { Post } from "./api";
import type { FeedAction } from "./feed";
import { createLiveClient, type LiveClientOptions, type LiveEvent, type LiveStatus } from "./live";

/** The feed store action for one live event. */
export function liveAction(event: LiveEvent, viewerId: number): FeedAction {
  switch (event.type) {
    case "post.created":
      // "live" also swaps out my own pending copy of the same post, so it never shows twice.
      return { type: "live", post: event.post, viewerId };
    case "post.deleted":
      return { type: "remove", id: event.post_id };
    case "cheer.updated":
      return { type: "cheer", id: event.post_id, count: event.cheer_count, cheered: event.cheered_by_me };
  }
}

export type UseLiveFeedOptions = {
  dispatch: Dispatch<FeedAction>;
  viewerId: number;
  /** Fetch recent posts to merge in after a reconnect (events sent while we were away are lost). */
  catchUp?: () => Promise<readonly Post[]>;
  /** For tests: the socket factory. Defaults to the browser's WebSocket. */
  socket?: LiveClientOptions["socket"];
};

/** Keep a post list in sync with the live feed while mounted. Returns the connection status. */
export function useLiveFeed({ dispatch, viewerId, catchUp, socket }: UseLiveFeedOptions): LiveStatus {
  const [status, setStatus] = useState<LiveStatus>("connecting");
  const latest = useRef({ dispatch, viewerId, catchUp });

  useEffect(() => {
    latest.current = { dispatch, viewerId, catchUp };
  }, [dispatch, viewerId, catchUp]);

  useEffect(() => {
    let active = true; // false once cleaned up, so our own stop() doesn't show as "stopped"
    const client = createLiveClient({
      socket,
      onStatus: (next) => {
        if (active) setStatus(next);
      },
      onEvent: (event) => latest.current.dispatch(liveAction(event, latest.current.viewerId)),
      onReconnect: () => {
        const { catchUp: fetchRecent, dispatch: send } = latest.current;
        fetchRecent?.()
          .then((posts) => send({ type: "merge", posts }))
          .catch(() => {
            // Best effort: the next page load shows anything still missing.
          });
      },
    });
    return () => {
      active = false;
      client.stop();
    };
  }, [socket]);

  return status;
}
