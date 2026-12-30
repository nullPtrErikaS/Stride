"use client";

import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import {
  ApiError, acceptRequest, cancelRequest, declineRequest, getProfile, getUserPosts, removeFriend, sendRequest,
  type Post, type Profile, type Streak,
} from "@/lib/api";
import { milestonePosts, todayIn } from "@/lib/streak";
import { usePostList } from "@/lib/use-post-list";
import { useActionMenu } from "./ActionMenu";
import { useSession } from "./AppShell";
import { CheckIcon, FlameIcon, LockIcon, LogOutIcon, PlusIcon, UserMinusIcon } from "./icons";
import { PostList } from "./PostList";
import { StreakHero } from "./StreakBadge";
import { Avatar, Button, ButtonLink, ErrorPanel, Loading, SectionLabel, Spinner, cx } from "./ui";

type State =
  | { status: "loading" }
  | { status: "missing" }
  | { status: "error"; message: string }
  | { status: "ready"; profile: Profile };

export function ProfileView({ username }: { username: string }) {
  const { user, refreshUser, logOut } = useSession();
  const [state, setState] = useState<State>({ status: "loading" });
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    getProfile(username, controller.signal)
      .then((profile) => setState({ status: "ready", profile }))
      .catch((error: unknown) => {
        if (controller.signal.aborted) return;
        if (error instanceof ApiError && error.status === 404) setState({ status: "missing" });
        else setState((prev) => (prev.status === "ready" ? prev : { status: "error", message: error instanceof ApiError ? error.detail : "Couldn't load this profile." }));
      });
    return () => controller.abort();
  }, [username, attempt]);

  const reload = useCallback(() => setAttempt((n) => n + 1), []);
  // Deleting my own post can change my streak: re-read it for the header and for this profile.
  const onOwnPostRemoved = useCallback(() => {
    void refreshUser();
    reload();
  }, [refreshUser, reload]);

  if (state.status === "loading") return <Loading label="Loading profile…" />;
  if (state.status === "error") {
    return (
      <ErrorPanel
        message={state.message}
        onRetry={() => {
          setState({ status: "loading" });
          reload();
        }}
      />
    );
  }
  if (state.status === "missing") {
    return (
      <div className="rounded-2xl border border-dashed border-line-strong px-6 py-12 text-center">
        <h1 className="font-display text-xl font-semibold tracking-tight">No one goes by @{username}</h1>
        <p className="mt-1 text-sm text-muted">Check the spelling, or search for them on the Friends page.</p>
        <ButtonLink href="/friends" variant="secondary" className="mt-5">
          Find friends
        </ButtonLink>
      </div>
    );
  }

  const { profile } = state;
  const self = profile.relationship === "self";
  const canSeePosts = self || profile.relationship === "friends";

  return (
    <div className="mx-auto flex w-full max-w-2xl flex-col gap-6">
      <section aria-label="Profile" className="rounded-3xl bg-surface p-5 shadow-card ring-1 ring-line/80 sm:p-6">
        <div className="flex flex-wrap items-center gap-4">
          <Avatar name={profile.display_name} seed={profile.username} size="lg" className="ring-4 ring-surface shadow-float" />
          <div className="min-w-0 flex-1">
            <h1 className="truncate font-display text-2xl font-extrabold tracking-tight sm:text-3xl">{profile.display_name}</h1>
            <p className="truncate text-sm text-muted">@{profile.username}</p>
          </div>
          <RelationshipActions profile={profile} onChanged={reload} onLogOut={logOut} />
        </div>

        {self ? null : (
          <div className="mt-5">
            {profile.streak ? (
              <div className="grid grid-cols-2 gap-3">
                {profile.friend_streak ? <StreakTile title="Together" streak={profile.friend_streak} primary /> : null}
                <StreakTile title="Their streak" streak={profile.streak} />
              </div>
            ) : (
              <p className="flex items-center gap-3 rounded-2xl bg-sunken px-4 py-3 text-sm text-muted">
                <LockIcon size={18} className="shrink-0" />
                Become friends to see their streak
              </p>
            )}
          </div>
        )}
      </section>

      {self && profile.streak ? (
        <section aria-labelledby="streak-label" className="flex flex-col gap-2">
          <SectionLabel id="streak-label">Your streak</SectionLabel>
          <StreakHero streak={profile.streak} today={todayIn(user.tz)} wideStrip />
        </section>
      ) : null}

      <section aria-labelledby="posts-label" className="flex flex-col gap-1">
        <SectionLabel id="posts-label" tabIndex={-1}>{self ? "Your posts" : "Posts"}</SectionLabel>
        {canSeePosts ? (
          <ProfilePosts
            key={`${profile.username}:${profile.relationship}`}
            profile={profile}
            viewerId={user.id}
            viewerTz={user.tz}
            onRemoved={self ? onOwnPostRemoved : undefined}
            streak={self ? profile.streak : null}
          />
        ) : (
          <LockedPosts name={profile.display_name} />
        )}
      </section>
    </div>
  );
}

/**
 * One streak stat. Both tiles share one type scale and height so their numbers and "Best" lines line up;
 * the primary tile (Together) differs only by its warm tint.
 */
function StreakTile({ title, streak, primary = false }: { title: string; streak: Streak; primary?: boolean }) {
  const lit = streak.alive && streak.current > 0;
  const friend = title === "Together";
  return (
    <div
      data-testid="streak-tile"
      className={cx("grid min-w-0 grid-rows-[auto_auto_auto] gap-1.5 rounded-2xl px-4 py-3", primary ? "bg-accent-soft ring-1 ring-accent/20" : "bg-sunken ring-1 ring-line")}
    >
      <p className={cx("text-[13px] font-semibold leading-5", primary ? "text-accent-strong" : "text-muted")}>{title}</p>
      <p className="flex h-9 items-center gap-1.5">
        <span className="sr-only">
          {streak.current} {friend ? "day friend streak" : "day streak"}
        </span>
        <FlameIcon lit={lit} size={26} className="shrink-0" />
        <span aria-hidden="true" className={cx("font-display text-3xl font-extrabold leading-none tabular-nums tracking-tight", !lit && "text-muted")}>
          {streak.current}
        </span>
        <span aria-hidden="true" className="self-end pb-0.5 text-sm font-medium text-muted">
          {streak.current === 1 ? "day" : "days"}
        </span>
      </p>
      <p className="truncate text-xs leading-4 text-muted">{friend && !lit ? "Start a streak together" : `Best ${streak.longest}`}</p>
    </div>
  );
}

function LockedPosts({ name }: { name: string }) {
  return (
    <div data-testid="posts-locked" className="mt-2 rounded-3xl border border-dashed border-line-strong px-6 py-10 text-center">
      <span className="mx-auto grid size-12 place-items-center rounded-full bg-sunken text-muted">
        <LockIcon size={22} />
      </span>
      <p className="mt-4 font-display text-lg font-semibold tracking-tight">Posts are just for friends</p>
      <p className="mx-auto mt-1 max-w-xs text-sm text-muted">When you and {name} are friends, you&apos;ll see what they get done each day.</p>
    </div>
  );
}

function ProfilePosts({
  profile, viewerId, viewerTz, onRemoved, streak = null,
}: {
  profile: Profile;
  viewerId: number;
  viewerTz: string;
  onRemoved?: () => void;
  /** My own streak, on my own profile: posts that hit a milestone get the chip, as in the feed. */
  streak?: Streak | null;
}) {
  const load = useCallback(
    (cursor: string | null, signal?: AbortSignal) => getUserPosts(profile.username, { cursor, signal }),
    [profile.username],
  );
  const list = usePostList(load, { onRemoved });
  const milestones = useMemo(() => (streak ? milestonePosts(list.state.items, streak) : new Map<number, number>()), [list.state.items, streak]);
  const badgeFor = useCallback((post: Post) => {
    const days = milestones.get(post.id);
    return days ? `${days}-day streak` : null;
  }, [milestones]);
  if (list.status.kind === "error" && list.status.error.status === 404) return <LockedPosts name={profile.display_name} />;
  return (
    <PostList
      list={list}
      viewerId={viewerId}
      viewerTz={viewerTz}
      showAuthor={false}
      badgeFor={badgeFor}
      label={`Posts by ${profile.display_name}`}
      headingId="posts-label"
      empty={
        <p className="mt-2 rounded-3xl border border-dashed border-line-strong px-6 py-8 text-center text-sm text-muted">
          {profile.relationship === "self" ? "You haven't posted yet. Your wins will show up here." : `${profile.display_name} hasn't posted yet.`}
        </p>
      }
    />
  );
}

/**
 * The action(s) for this profile: Add, Requested/Cancel, Accept/Decline, Friends + ⋯ (Remove friend),
 * or, on your own profile, Log out.
 */
function RelationshipActions({ profile, onChanged, onLogOut }: { profile: Profile; onChanged: () => void; onLogOut: () => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const u = profile.username;
  const menu = useActionMenu({
    label: `Options for @${u}`,
    actions: [
      {
        label: "Remove friend",
        danger: true,
        icon: <UserMinusIcon size={18} />,
        confirm: { question: `Remove @${u}?`, confirmLabel: "Remove", onConfirm: () => run(() => removeFriend(u)) },
      },
    ],
  });

  // Your own profile: Log out sits behind ⋯ (it's also in the avatar menu), not as the card's big button.
  const selfMenu = useActionMenu({
    label: "Profile options",
    actions: [{ label: "Log out", onSelect: onLogOut, icon: <LogOutIcon size={18} /> }],
  });

  async function run(action: () => Promise<unknown>) {
    setBusy(true);
    setError(null);
    try {
      await action();
    } catch (err) {
      setError(err instanceof ApiError ? err.detail : "That didn't work. Try again.");
    } finally {
      setBusy(false);
      onChanged();
    }
  }

  let buttons: ReactNode = null;
  switch (profile.relationship) {
    case "self":
      buttons = selfMenu.trigger;
      break;
    case "none":
      buttons = (
        <Button disabled={busy} onClick={() => void run(() => sendRequest(u))}>
          {busy ? <Spinner /> : <PlusIcon size={16} />}
          Add friend
        </Button>
      );
      break;
    case "outgoing":
      buttons = (
        <>
          <Button variant="ghost" size="sm" disabled>
            <CheckIcon size={16} />
            Requested
          </Button>
          <Button variant="secondary" size="sm" disabled={busy} onClick={() => void run(() => cancelRequest(u))}>
            Cancel request
          </Button>
        </>
      );
      break;
    case "incoming":
      buttons = (
        <>
          <Button disabled={busy} onClick={() => void run(() => acceptRequest(u))}>
            Accept
          </Button>
          <Button variant="secondary" disabled={busy} onClick={() => void run(() => declineRequest(u))}>
            Decline
          </Button>
        </>
      );
      break;
    case "friends":
      buttons = (
        <>
          <span className="inline-flex min-h-9 items-center gap-1.5 rounded-full bg-sunken px-3 text-sm font-semibold text-ink ring-1 ring-line">
            <CheckIcon size={16} />
            Friends
          </span>
          {menu.trigger}
        </>
      );
      break;
  }

  return (
    // Below sm the actions take their own line under the name, so the name keeps its width.
    <div data-testid="profile-actions" className={cx("flex flex-col gap-1 sm:basis-auto sm:items-end", profile.relationship === "self" ? "items-end" : "basis-full items-start")}>
      <div className="flex flex-wrap items-center justify-start gap-1.5 sm:justify-end">{buttons}</div>
      {menu.panel}
      {error ? (
        <p role="alert" className="text-sm text-danger">
          {error}
        </p>
      ) : null}
    </div>
  );
}
