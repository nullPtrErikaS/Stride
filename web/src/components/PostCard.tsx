"use client";

import Link from "next/link";
import { useState } from "react";
import type { Post } from "@/lib/api";
import { isTemp } from "@/lib/feed";
import { fullTime, postStamp, postTime } from "@/lib/time";
import { useActionMenu } from "./ActionMenu";
import { CheerIcon, FlameIcon, TrashIcon } from "./icons";
import { Avatar, cx } from "./ui";

/** Optimistic posts carry negative ids until the server answers. */
export const isPending = isTemp;

export function PostCard({
  id, post, now, tz, mine, onCheer, onDelete, showAuthor = true, badge = null, celebrate = false,
}: {
  /** DOM id of the article, so a list can move focus to it (it takes focus with tabIndex -1). */
  id?: string;
  post: Post;
  now: number;
  /** The viewer's time zone, for clock times on older posts. */
  tz: string;
  mine: boolean;
  onCheer: (post: Post) => void;
  onDelete: (post: Post) => Promise<void>;
  /** Off in single-author lists (a profile): the header then shows only the time. */
  showAuthor?: boolean;
  /** A milestone this post marks, e.g. "30-day streak": the card gets a warm tint and a chip. */
  badge?: string | null;
  /** This post just reached the milestone: the chip shines once and the card glows (no motion if reduced). */
  celebrate?: boolean;
}) {
  const pending = isPending(post);
  // Bumped on each cheer so the pop animation replays.
  const [pop, setPop] = useState(0);
  const profile = `/u/${post.author.username}`;
  const cheered = post.cheered_by_me;
  const menu = useActionMenu({
    label: "Post options",
    actions: [
      {
        label: "Delete post",
        danger: true,
        icon: <TrashIcon size={18} />,
        confirm: { question: "Delete this post?", confirmLabel: "Delete", onConfirm: () => onDelete(post) },
      },
    ],
    // The ⋯ stays out of the way until the card is hovered or something in it has focus (so it is still
    // reached by Tab); on touch screens, where there is no hover, it is always shown.
    triggerClassName:
      "opacity-0 transition-opacity group-hover/post:opacity-100 group-focus-within/post:opacity-100 focus-visible:opacity-100 aria-expanded:opacity-100 pointer-coarse:opacity-100",
  });

  return (
    <article
      id={id}
      tabIndex={id ? -1 : undefined}
      aria-busy={pending || undefined}
      className={cx(
        "group/post rounded-2xl px-4 py-3 ring-1 transition-shadow focus-visible:outline-offset-2 sm:px-5 sm:py-3.5",
        badge ? "bg-accent-soft ring-accent/25" : "bg-surface shadow-card ring-line/80",
        celebrate && "animate-milestone-glow",
        pending && "opacity-60",
      )}
    >
      <div className="flex items-start gap-3">
        {showAuthor ? (
          <Link href={profile} tabIndex={-1} className="mt-0.5 rounded-full" aria-hidden="true">
            <Avatar name={post.author.display_name} seed={post.author.username} size="sm" />
          </Link>
        ) : null}
        <div className="min-w-0 flex-1">
          <header className="flex min-w-0 items-baseline gap-x-1.5 text-[13px] leading-5">
            {showAuthor ? (
              <>
                <Link href={profile} className="min-w-0 truncate rounded font-semibold text-ink hover:underline">
                  {post.author.display_name}
                </Link>
                {/* The handle is secondary: shown from sm up, kept for screen readers below it. */}
                <span data-testid="post-username" className="sr-only truncate text-muted sm:not-sr-only">
                  @{post.author.username}
                </span>
                <span aria-hidden="true" className="shrink-0 text-muted">·</span>
              </>
            ) : null}
            {pending ? (
              <span className="shrink-0 whitespace-nowrap text-muted">Posting…</span>
            ) : (
              <time dateTime={post.created_at} title={fullTime(post.created_at)} className="shrink-0 whitespace-nowrap text-muted">
                {showAuthor ? postTime(post.created_at, tz, now) : postStamp(post.created_at, tz, now)}
              </time>
            )}
            {badge ? (
              <span
                data-testid="milestone-chip"
                className={cx(
                  "relative ml-1 inline-flex shrink-0 items-center gap-1 self-center overflow-hidden rounded-full bg-surface px-2 py-0.5 text-xs font-bold text-accent-strong ring-1 ring-accent/25",
                  celebrate && "milestone-shine",
                )}
              >
                <FlameIcon size={13} className={celebrate ? "origin-bottom animate-flame-grow" : undefined} />
                {badge}
              </span>
            ) : null}
            {/* The action cluster ends the meta line at a fixed width (cheer, a reserved count slot, then ⋯ or
                an empty slot of the same size), so icons line up from card to card whatever the counts.
                Negative margins keep the 44px targets from growing the row. */}
            <span data-testid="post-actions" className="-my-3 -mr-2 ml-auto flex shrink-0 items-center self-center">
              <button
                type="button"
                aria-pressed={cheered}
                disabled={pending}
                onClick={() => {
                  if (!cheered) setPop((n) => n + 1);
                  onCheer(post);
                }}
                className={cx(
                  "group/cheer inline-flex min-h-11 items-center gap-0.5 rounded-full pl-1.5 pr-0.5 text-sm font-semibold transition-colors disabled:cursor-not-allowed",
                  cheered ? "text-accent" : "text-muted hover:text-ink",
                )}
              >
                <span
                  key={pop}
                  className={cx(
                    "grid size-8 place-items-center rounded-full transition-colors",
                    cheered ? "bg-accent-soft ring-1 ring-accent/20" : "group-hover/cheer:bg-sunken",
                    pop > 0 && cheered && "animate-cheer-pop",
                  )}
                >
                  <CheerIcon size={21} active={cheered} />
                </span>
                <span className="sr-only">
                  Cheer, {post.cheer_count} {post.cheer_count === 1 ? "cheer" : "cheers"}
                </span>
                <span aria-hidden="true" data-testid="cheer-count" className="w-[2.5ch] text-left tabular-nums">
                  {post.cheer_count > 0 ? post.cheer_count : ""}
                </span>
              </button>
              {mine && !pending ? menu.trigger : <span aria-hidden="true" className="inline-block w-11" />}
            </span>
          </header>
          <p className="mt-1 whitespace-pre-wrap break-words text-base font-medium leading-snug text-ink sm:text-[17px]">{post.text}</p>
        </div>
      </div>
      {menu.panel ? <div className="mt-2">{menu.panel}</div> : null}
    </article>
  );
}
