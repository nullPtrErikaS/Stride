"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { listFriends, listRequests, type Friend, type FriendRequests } from "@/lib/api";
import { rankFriends } from "@/lib/friends";
import { StreakBadge } from "./StreakBadge";
import { Avatar } from "./ui";

/** The rail only shows from this width up, so it only loads there. */
export const RAIL_QUERY = "(min-width: 1024px)";

type Data = { friends: Friend[]; requests: FriendRequests };

/** True while the viewport is at least `query` wide (false where matchMedia isn't available). */
function useMedia(query: string): boolean {
  const [matches, setMatches] = useState(false);
  useEffect(() => {
    if (typeof window.matchMedia !== "function") return;
    const media = window.matchMedia(query);
    const update = () => setMatches(media.matches);
    update();
    media.addEventListener("change", update);
    return () => media.removeEventListener("change", update);
  }, [query]);
  return matches;
}

/**
 * Desktop rail under the streak card: friends ranked by shared streak and pending requests.
 * It is extra, so a failure just leaves it out (no alerts competing with the feed's).
 */
export function FeedRail() {
  const wide = useMedia(RAIL_QUERY);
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
                <Link href={`/u/${f.user.username}`} className="min-w-0 flex-1 truncate rounded text-sm font-medium hover:underline">
                  {f.user.display_name}
                </Link>
                {f.friend_streak.alive && f.friend_streak.current > 0 ? (
                  <StreakBadge streak={f.friend_streak} size="sm" label="day friend streak" />
                ) : (
                  <span className="text-xs text-muted">Post together</span>
                )}
              </li>
            ))}
          </ol>
        )}
      </section>
    </div>
  );
}
