"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { listFriends, listRequests, type Friend, type FriendRequests } from "@/lib/api";
import { rankFriends } from "@/lib/friends";
import { useMedia } from "@/lib/use-media";
import { FlameIcon } from "./icons";
import { StreakBadge } from "./StreakBadge";
import { Avatar } from "./ui";

/** The rail only shows from this width up, so it only loads there. */
export const RAIL_QUERY = "(min-width: 1024px)";

type Data = { friends: Friend[]; requests: FriendRequests };

/**
 * Desktop rail under the streak card: friends ranked by shared streak and pending requests.
 * It is extra, so a failure just leaves it out (no alerts competing with the feed's).
 */
export function FeedRail() {
  const wide = useMedia(RAIL_QUERY) === true;
  const [data, setData] = useState<Data | null>(null);

  useEffect(() => {
    if (!wide) return;
    const controller = new AbortController();
    Promise.all([listFriends(controller.signal), listRequests(controller.signal)])
      .then(([friends, requests]) => setData({ friends, requests }))
      .catch(() => {
        // Leave the rail empty; the Friends page has the full story and its own errors.
      });
    return () => controller.abort();
  }, [wide]);

  if (!wide || !data) return null;
  const incoming = data.requests.incoming.length;
  const top = rankFriends(data.friends).slice(0, 5);

  return (
    <div data-testid="feed-rail" className="flex flex-col gap-4">
      {incoming > 0 ? (
        <Link
          href="/friends"
          className="flex items-center gap-3 rounded-2xl bg-surface px-4 py-3 shadow-card ring-1 ring-line/80 transition-colors hover:bg-sunken"
        >
          <span className="grid size-9 place-items-center rounded-full bg-accent-fill font-display text-sm font-bold text-on-accent">{incoming}</span>
          <span className="min-w-0 flex-1 text-sm font-semibold">
            {incoming === 1 ? "Friend request" : "Friend requests"}
            <span className="block text-xs font-normal text-muted">Review on the Friends page</span>
          </span>
          <span aria-hidden="true" className="text-muted">
            →
          </span>
        </Link>
      ) : null}

      <section aria-labelledby="rail-friends" className="rounded-2xl bg-surface p-4 shadow-card ring-1 ring-line/80">
        <div className="flex items-baseline justify-between">
          <h2 id="rail-friends" className="font-display text-[15px] font-semibold tracking-tight">
            Streaks together
          </h2>
          <Link href="/friends" className="rounded text-xs font-semibold text-accent hover:underline">
            All friends
          </Link>
        </div>
        {top.length === 0 ? (
          <p className="mt-2 text-sm text-muted">Add a friend and post on the same days to start a streak together.</p>
        ) : (
          <ol className="mt-2 flex flex-col">
            {top.map((f) => (
              <li key={f.user.id} className="flex min-h-12 items-center gap-2.5">
                <Avatar name={f.user.display_name} seed={f.user.username} size="xs" />
                <Link href={`/u/${f.user.username}`} title={f.user.display_name} className="line-clamp-2 min-w-0 flex-1 break-words rounded text-sm font-medium leading-snug hover:underline">
                  {f.user.display_name}
                </Link>
                {f.friend_streak.alive && f.friend_streak.current > 0 ? (
                  <StreakBadge streak={f.friend_streak} size="sm" label="day friend streak" />
                ) : (
                  <span className="whitespace-nowrap text-xs font-medium text-muted">Start a streak together</span>
                )}
              </li>
            ))}
          </ol>
        )}
      </section>
    </div>
  );
}

/** The first word of a display name, for tight chips. */
const firstName = (name: string) => name.trim().split(/\s+/)[0] ?? name;

/**
 * Phones only (below lg, where the rail is hidden): live shared streaks as a row of chips under the
 * streak card. Loads only once the screen is known to be narrow; a failure just leaves it out.
 */
export function StreaksStrip() {
  const narrow = useMedia(RAIL_QUERY) === false;
  const [friends, setFriends] = useState<Friend[] | null>(null);

  useEffect(() => {
    if (!narrow) return;
    const controller = new AbortController();
    listFriends(controller.signal)
      .then(setFriends)
      .catch(() => {
        // Extra, like the rail: leave it out.
      });
    return () => controller.abort();
  }, [narrow]);

  if (!narrow || !friends || friends.length === 0) return null;
  const live = rankFriends(friends).filter((f) => f.friend_streak.alive && f.friend_streak.current > 0).slice(0, 8);

  return (
    <section aria-labelledby="strip-friends" data-testid="streaks-strip" className="flex flex-col gap-2 lg:hidden">
      <div className="flex items-baseline justify-between px-1">
        <h2 id="strip-friends" className="font-display text-[15px] font-semibold tracking-tight">
          Streaks together
        </h2>
        <Link href="/friends" className="rounded text-xs font-semibold text-accent hover:underline">
          All friends
        </Link>
      </div>
      {live.length === 0 ? (
        <p className="rounded-2xl bg-surface px-4 py-3 text-sm text-muted ring-1 ring-line/80">
          <span className="font-semibold text-ink">Start a streak together:</span> post on the same day as a friend.
        </p>
      ) : (
        <ul className="-mx-4 flex snap-x gap-2 overflow-x-auto px-4 pb-1 [scrollbar-width:none]">
          {live.map((f) => (
            <li key={f.user.id} className="snap-start">
              <Link
                href={`/u/${f.user.username}`}
                className="flex min-h-11 items-center gap-2 whitespace-nowrap rounded-full bg-surface py-1 pl-1 pr-3 shadow-card ring-1 ring-line/80"
              >
                <Avatar name={f.user.display_name} seed={f.user.username} size="xs" />
                <span className="text-sm font-medium">{firstName(f.user.display_name)}</span>
                <span className="inline-flex items-center gap-0.5 font-display text-sm font-bold tabular-nums">
                  <FlameIcon aria-hidden="true" size={16} />
                  {f.friend_streak.current}
                  <span className="sr-only"> day friend streak</span>
                </span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
