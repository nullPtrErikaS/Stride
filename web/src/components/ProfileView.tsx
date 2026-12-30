"use client";

import { useCallback, useEffect, useState, type ReactNode } from "react";
import {
  ApiError, acceptRequest, cancelRequest, declineRequest, getProfile, getUserPosts, removeFriend, sendRequest,
  type Profile, type Streak,
} from "@/lib/api";
import { usePostList } from "@/lib/use-post-list";
import { useSession } from "./AppShell";
import { ConfirmButton } from "./ConfirmButton";
import { CheckIcon, LockIcon, PlusIcon } from "./icons";
import { PostList } from "./PostList";
import { StreakBadge } from "./StreakBadge";
import { Avatar, Button, ButtonLink, ErrorPanel, Loading, SectionLabel, Spinner } from "./ui";

type State =
  | { status: "loading" }
  | { status: "missing" }
  | { status: "error"; message: string }
  | { status: "ready"; profile: Profile };

export function ProfileView({ username }: { username: string }) {
  const { user, refreshUser } = useSession();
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
  const canSeePosts = profile.relationship === "self" || profile.relationship === "friends";

  return (
    <div className="flex flex-col gap-8">
      <section aria-label="Profile" className="rounded-2xl border border-line bg-surface p-5 shadow-card sm:p-6">
        <div className="flex flex-wrap items-center gap-4">
          <Avatar name={profile.display_name} seed={profile.username} size="lg" />
          <div className="min-w-0 flex-1">
            <h1 className="truncate font-display text-2xl font-bold tracking-tight">{profile.display_name}</h1>
            <p className="truncate text-sm text-muted">@{profile.username}</p>
          </div>
          <RelationshipActions profile={profile} onChanged={reload} />
        </div>

        <div className="mt-6 border-t border-line pt-5">
          {profile.streak ? (
            <div className="grid gap-3 sm:grid-cols-2">
              <StreakTile title={profile.relationship === "self" ? "Your streak" : "Their streak"} streak={profile.streak} />
              {profile.friend_streak ? <StreakTile title="Together" streak={profile.friend_streak} hint="Days you both posted" /> : null}
            </div>
          ) : (
            <p className="flex items-center gap-3 rounded-xl bg-sunken px-4 py-3 text-sm text-muted">
              <LockIcon size={18} className="shrink-0" />
              Become friends to see their streak
            </p>
          )}
        </div>
      </section>

      <section aria-labelledby="posts-label" className="flex flex-col gap-3">
        <SectionLabel id="posts-label" tabIndex={-1}>{profile.relationship === "self" ? "Your posts" : "Posts"}</SectionLabel>
        {canSeePosts ? (
          <ProfilePosts
            key={`${profile.username}:${profile.relationship}`}
            profile={profile}
            viewerId={user.id}
            onRemoved={profile.relationship === "self" ? onOwnPostRemoved : undefined}
          />
        ) : (
          <LockedPosts name={profile.display_name} />
        )}
      </section>
    </div>
  );
}

function StreakTile({ title, streak, hint }: { title: string; streak: Streak; hint?: string }) {
  return (
    <div className="flex items-center justify-between gap-3 rounded-xl border border-line bg-sunken/60 px-4 py-3">
      <div>
        <p className="text-sm font-semibold">{title}</p>
        <p className="text-xs text-muted">
          {hint ? `${hint} · ` : ""}Longest {streak.longest}
        </p>
      </div>
      <StreakBadge streak={streak} label={title === "Together" ? "day friend streak" : "day streak"} />
    </div>
  );
}

function LockedPosts({ name }: { name: string }) {
  return (
    <div data-testid="posts-locked" className="rounded-2xl border border-dashed border-line-strong px-6 py-10 text-center">
      <span className="mx-auto grid size-12 place-items-center rounded-full bg-sunken text-muted">
        <LockIcon size={22} />
      </span>
      <p className="mt-4 font-display text-lg font-semibold tracking-tight">Posts are just for friends</p>
      <p className="mx-auto mt-1 max-w-xs text-sm text-muted">When you and {name} are friends, you&apos;ll see what they get done each day.</p>
    </div>
  );
}

function ProfilePosts({ profile, viewerId, onRemoved }: { profile: Profile; viewerId: number; onRemoved?: () => void }) {
  const load = useCallback(
    (cursor: string | null, signal?: AbortSignal) => getUserPosts(profile.username, { cursor, signal }),
    [profile.username],
  );
  const list = usePostList(load, { onRemoved });
  if (list.status.kind === "error" && list.status.error.status === 404) return <LockedPosts name={profile.display_name} />;
  return (
    <PostList
      list={list}
      viewerId={viewerId}
      label={`Posts by ${profile.display_name}`}
      headingId="posts-label"
      empty={
        <p className="rounded-2xl border border-dashed border-line-strong px-6 py-8 text-center text-sm text-muted">
          {profile.relationship === "self" ? "You haven't posted yet. Your wins will show up here." : `${profile.display_name} hasn't posted yet.`}
        </p>
      }
    />
  );
}

/** The friend action(s) for this profile: Add, Requested/Cancel, Accept/Decline, or Friends/Remove. */
function RelationshipActions({ profile, onChanged }: { profile: Profile; onChanged: () => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const u = profile.username;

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
      return null;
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
          <span className="inline-flex min-h-11 items-center gap-1.5 px-2 text-sm font-medium text-muted">
            <CheckIcon size={16} />
            Friends
          </span>
          <ConfirmButton label="Remove friend" question={`Remove @${u}?`} confirmLabel="Remove" onConfirm={() => run(() => removeFriend(u))} />
        </>
      );
      break;
  }

  return (
    // Below sm the actions take their own line under the name, so the name keeps its width.
    <div data-testid="profile-actions" className="flex basis-full flex-col items-start gap-1 sm:basis-auto sm:items-end">
      <div className="flex flex-wrap items-center justify-start gap-1.5 sm:justify-end">{buttons}</div>
      {error ? (
        <p role="alert" className="text-sm text-danger">
          {error}
        </p>
      ) : null}
    </div>
  );
}
