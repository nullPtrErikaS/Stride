"use client";

import Link from "next/link";
import { useState } from "react";
import type { Post } from "@/lib/api";
import { isTemp } from "@/lib/feed";
import { fullTime, relativeTime } from "@/lib/time";
import { ConfirmButton } from "./ConfirmButton";
import { CheerIcon, TrashIcon } from "./icons";
import { Avatar, cx } from "./ui";

/** Optimistic posts carry negative ids until the server answers. */
export const isPending = isTemp;

export function PostCard({
  id, post, now, mine, onCheer, onDelete,
}: {
  /** DOM id of the article, so a list can move focus to it (it takes focus with tabIndex -1). */
  id?: string;
  post: Post;
  now: number;
  mine: boolean;
  onCheer: (post: Post) => void;
  onDelete: (post: Post) => Promise<void>;
}) {
  const pending = isPending(post);
  // Bumped on each cheer so the pop animation replays.
  const [pop, setPop] = useState(0);
  const profile = `/u/${post.author.username}`;

  return (
    <article
      id={id}
      tabIndex={id ? -1 : undefined}
      aria-busy={pending || undefined}
      className={cx("flex gap-3 px-4 py-4 focus-visible:-outline-offset-2 sm:px-5", pending && "opacity-60")}
    >
      <Link href={profile} tabIndex={-1} className="mt-0.5 rounded-full" aria-hidden="true">
        <Avatar name={post.author.display_name} seed={post.author.username} />
      </Link>
      <div className="min-w-0 flex-1">
        {/* Below sm it stays on one line: @username gives way (ellipsis) so the time never wraps alone. */}
        <header className="flex items-baseline gap-x-1.5 text-sm sm:flex-wrap">
          <Link href={profile} className="max-w-[70%] shrink-0 truncate rounded font-semibold text-ink hover:underline sm:max-w-none">
            {post.author.display_name}
          </Link>
          <span data-testid="post-username" className="min-w-0 truncate text-muted sm:overflow-visible">
            @{post.author.username}
          </span>
          <span aria-hidden="true" className="shrink-0 text-muted">·</span>
          {pending ? (
            <span className="shrink-0 whitespace-nowrap text-muted">Posting…</span>
          ) : (
            <time dateTime={post.created_at} title={fullTime(post.created_at)} className="shrink-0 whitespace-nowrap text-muted">
              {relativeTime(post.created_at, now)}
            </time>
          )}
        </header>
        <p className="mt-1 whitespace-pre-wrap break-words text-[15px] leading-relaxed text-ink">{post.text}</p>
        <footer className="-ml-3 mt-1 flex min-h-11 items-center justify-between">
          <button
            type="button"
            aria-pressed={post.cheered_by_me}
            disabled={pending}
            onClick={() => {
              if (!post.cheered_by_me) setPop((n) => n + 1);
              onCheer(post);
            }}
            className={cx(
              "group inline-flex min-h-11 min-w-11 items-center gap-1.5 rounded-xl px-3 text-sm font-medium transition-colors disabled:cursor-not-allowed",
              post.cheered_by_me ? "text-accent" : "text-muted hover:bg-sunken hover:text-ink",
            )}
          >
            <span key={pop} className={cx("inline-grid", pop > 0 && post.cheered_by_me && "animate-cheer-pop")}>
              <CheerIcon size={19} fill={post.cheered_by_me ? "currentColor" : "none"} />
            </span>
            <span className="sr-only">
              Cheer, {post.cheer_count} {post.cheer_count === 1 ? "cheer" : "cheers"}
            </span>
            <span aria-hidden="true" data-testid="cheer-count" className="tabular-nums">
              {post.cheer_count > 0 ? post.cheer_count : ""}
            </span>
          </button>
          {mine && !pending ? (
            <ConfirmButton
              label="Delete post"
              labelHidden
              icon={<TrashIcon size={18} />}
              question="Delete this post?"
              confirmLabel="Delete"
              onConfirm={() => onDelete(post)}
            />
          ) : null}
        </footer>
      </div>
    </article>
  );
}
