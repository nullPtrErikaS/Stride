"use client";

import { useCallback, useRef } from "react";
import { createPost, getFeed, type Post } from "@/lib/api";
import { streakAfterPost, streakNote, todayIn } from "@/lib/streak";
import type { LiveStatus } from "@/lib/live";
import { useLiveFeed } from "@/lib/use-live-feed";
import { usePostList } from "@/lib/use-post-list";
import { useSession } from "./AppShell";
import { Composer } from "./Composer";
import { UsersIcon } from "./icons";
import { PostList } from "./PostList";
import { StreakBadge } from "./StreakBadge";
import { ButtonLink, SectionLabel, cx } from "./ui";

const loadFeed = (cursor: string | null, signal?: AbortSignal) => getFeed({ cursor, signal });
const recentPosts = async () => (await getFeed()).items;

const LIVE_TEXT: Record<LiveStatus, string> = { connecting: "Connecting…", live: "Live", reconnecting: "Reconnecting…", stopped: "" };

/** A small pill saying whether new posts arrive by themselves. */
function LiveIndicator({ status }: { status: LiveStatus }) {
  return (
    <p
      role="status"
      data-testid="live-status"
      className={cx(
        "inline-flex items-center gap-1.5 text-xs font-medium",
        status === "live" ? "text-ink" : "text-muted",
        status === "stopped" && "sr-only",
      )}
    >
      {status === "stopped" ? null : (
        <span
          aria-hidden="true"
          className={cx("size-2 rounded-full", status === "live" ? "bg-emerald-500" : "animate-pulse bg-line-strong")}
        />
      )}
      {LIVE_TEXT[status]}
    </p>
  );
}

export function FeedView() {
  const { user, setUser, refreshUser } = useSession();
  // Deleting today's post can end today's streak, so re-read it from the server.
  const onRemoved = useCallback(() => void refreshUser(), [refreshUser]);
  const list = usePostList(loadFeed, { onRemoved });
  const tempId = useRef(-1);
  const { dispatch } = list;
  const live = useLiveFeed({ dispatch, viewerId: user.id, catchUp: recentPosts });
  const today = todayIn(user.tz);
  const note = streakNote(user.streak, today);

  const onPost = useCallback(
    async (text: string) => {
      const temp: Post = {
        id: tempId.current--,
        author: { id: user.id, username: user.username, display_name: user.display_name },
        text,
        created_at: new Date().toISOString(),
        local_date: todayIn(user.tz),
        cheer_count: 0,
        cheered_by_me: false,
      };
      dispatch({ type: "upsert", post: temp });
      try {
        const saved = await createPost(text);
        dispatch({ type: "settle", tempId: temp.id, post: saved });
        setUser((u) => ({ ...u, streak: streakAfterPost(u.streak, saved.local_date) }));
      } catch (error) {
        dispatch({ type: "remove", id: temp.id });
        throw error;
      }
    },
    [dispatch, setUser, user.id, user.username, user.display_name, user.tz],
  );

  return (
    <div className="flex flex-col gap-8">
      <h1 className="sr-only">Feed</h1>
      <section aria-label="Today" className="overflow-hidden rounded-2xl border border-line bg-surface shadow-card">
        <div className="flex flex-col gap-3 border-b border-line bg-sunken/60 px-5 py-4 min-[420px]:flex-row min-[420px]:items-center min-[420px]:justify-between">
          <div className="flex items-center gap-3">
            <StreakBadge streak={user.streak} />
            <div className="leading-tight">
              <p aria-hidden="true" className="text-sm font-semibold">day streak</p>
              <p className="text-xs text-muted">Longest {user.streak.longest}</p>
            </div>
          </div>
          <p
            data-testid="streak-note"
            className={cx("text-sm min-[420px]:max-w-[14rem] min-[420px]:text-right", note.tone === "nudge" ? "font-medium text-accent" : "text-muted")}
          >
            {note.text}
          </p>
        </div>
        <div className="px-5 py-5">
          <Composer onPost={onPost} />
        </div>
      </section>

      <section aria-labelledby="feed-label" className="flex flex-col gap-3">
        <div className="flex items-center justify-between gap-3 pr-1">
          <SectionLabel id="feed-label" tabIndex={-1}>
            From you and your friends
          </SectionLabel>
          <LiveIndicator status={live} />
        </div>
        <PostList
          list={list}
          viewerId={user.id}
          label="Posts"
          headingId="feed-label"
          empty={
            <div className="rounded-2xl border border-dashed border-line-strong px-6 py-10 text-center">
              <span className="mx-auto grid size-12 place-items-center rounded-full bg-sunken text-muted">
                <UsersIcon size={22} />
              </span>
              <p className="mt-4 font-display text-lg font-semibold tracking-tight">Your feed is quiet</p>
              <p className="mx-auto mt-1 max-w-xs text-sm text-muted">
                Post your first win above, then add friends to see what they get done each day.
              </p>
              <ButtonLink href="/friends" variant="secondary" className="mt-5">
                Find friends
              </ButtonLink>
            </div>
          }
        />
      </section>
    </div>
  );
}
