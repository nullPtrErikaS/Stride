"use client";

import { useCallback, useMemo, useRef, useState } from "react";
import { createPost, getFeed, type Post } from "@/lib/api";
import { milestonePosts, reachedMilestone, shortStreakNote, streakAfterPost, streakNote, todayIn } from "@/lib/streak";
import type { LiveStatus } from "@/lib/live";
import { useLiveFeed } from "@/lib/use-live-feed";
import { usePostList } from "@/lib/use-post-list";
import { useSession } from "./AppShell";
import { Composer } from "./Composer";
import { FeedRail, StreaksStrip } from "./FeedRail";
import { UsersIcon } from "./icons";
import { MilestoneToast } from "./MilestoneToast";
import { PostList } from "./PostList";
import { StreakCompact, StreakHero } from "./StreakBadge";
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
  const postedToday = user.streak.last_date === today;
  const mine = useMemo(() => list.state.items.filter((p) => p.author.id === user.id && p.id > 0), [list.state.items, user.id]);
  const postedDates = useMemo(() => mine.map((p) => p.local_date), [mine]);
  // Posts of mine that took the live streak to a milestone (7, 14, 30…): the earliest post on each such day.
  // Only my own streak is known to the client, so friends' milestones aren't marked.
  const milestones = useMemo(() => milestonePosts(mine, user.streak), [mine, user.streak]);
  const badgeFor = useCallback((post: Post) => {
    const days = milestones.get(post.id);
    return days ? `${days}-day streak` : null;
  }, [milestones]);
  // A milestone reached just now, by a post made here: its card shines and a toast says so.
  const [celebration, setCelebration] = useState<{ postId: number; days: number } | null>(null);
  const closeToast = useCallback(() => setCelebration((c) => (c ? { ...c, days: 0 } : c)), []);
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
        const before = user.streak;
        const after = streakAfterPost(before, saved.local_date);
        const reached = reachedMilestone(before, after);
        if (reached) setCelebration({ postId: saved.id, days: reached });
        setUser((u) => ({ ...u, streak: streakAfterPost(u.streak, saved.local_date) }));
      } catch (error) {
        dispatch({ type: "remove", id: temp.id });
        throw error;
      }
    },
    [dispatch, setUser, user.id, user.username, user.display_name, user.tz, user.streak],
  );

  return (
    // Phone: one column (streak, composer, feed). From lg: the feed on the left, a sticky rail on the right.
    <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_20rem] lg:items-start lg:gap-8">
      <h1 className="sr-only">Feed</h1>
      {/* The full streak card and the rail: from lg only. Phones get the one-row streak in the composer card. */}
      <aside aria-label="Your streak and friends" className="hidden flex-col gap-4 lg:sticky lg:top-24 lg:col-start-2 lg:row-start-1 lg:flex">
        <StreakHero streak={user.streak} today={today} postedDates={postedDates} note={note} celebrate />
        <FeedRail />
      </aside>

      <div className="flex min-w-0 flex-col gap-5 lg:col-start-1 lg:row-start-1 lg:gap-6">
        <section aria-label="Post a win" className="rounded-3xl bg-surface p-4 shadow-card ring-1 ring-line/80 sm:p-5">
          <Composer
            onPost={onPost}
            postedToday={postedToday}
            lead={<StreakCompact streak={user.streak} today={today} postedDates={postedDates} note={shortStreakNote(user.streak, today)} />}
          />
        </section>
        <StreaksStrip />

        <section aria-labelledby="feed-label" className="flex flex-col gap-1">
          <div className="flex items-center justify-between gap-3 pr-1">
            <SectionLabel id="feed-label" tabIndex={-1}>
              From you and your friends
            </SectionLabel>
            <LiveIndicator status={live} />
          </div>
          <PostList
            list={list}
            viewerId={user.id}
            viewerTz={user.tz}
            badgeFor={badgeFor}
            celebrateId={celebration?.postId ?? null}
            label="Posts"
            headingId="feed-label"
            empty={
              <div className="mt-2 rounded-3xl border border-dashed border-line-strong px-6 py-10 text-center">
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
      <MilestoneToast days={celebration?.days || null} onClose={closeToast} />
    </div>
  );
}
