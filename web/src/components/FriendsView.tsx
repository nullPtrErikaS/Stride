"use client";

import { useCallback, useEffect, useId, useState } from "react";
import {
  ApiError, acceptRequest, cancelRequest, declineRequest, listFriends, listRequests, removeFriend, searchUsers, sendRequest,
  type Friend, type FriendRequests, type Relationship, type UserSearchItem,
} from "@/lib/api";
import { useDebouncedValue } from "@/lib/use-debounce";
import { ConfirmButton } from "./ConfirmButton";
import { CheckIcon, PlusIcon, SearchIcon } from "./icons";
import { StreakBadge } from "./StreakBadge";
import { UserRow } from "./UserRow";
import { Button, ErrorPanel, Loading, SectionLabel, Spinner } from "./ui";

export const SEARCH_DELAY_MS = 250;

type Lists = { status: "loading" } | { status: "error"; message: string } | { status: "ready"; friends: Friend[]; requests: FriendRequests };
type Search = { q: string; results: UserSearchItem[]; error: string | null };

const message = (error: unknown, fallback: string) => (error instanceof ApiError ? error.detail : fallback);

/** The one button a search result shows for each relationship. */
export function SearchAction({ relationship, busy, onAdd, onAccept }: { relationship: Relationship; busy: boolean; onAdd: () => void; onAccept: () => void }) {
  switch (relationship) {
    case "none":
      return (
        <Button variant="secondary" size="sm" disabled={busy} onClick={onAdd}>
          {busy ? <Spinner /> : <PlusIcon size={16} />}
          Add
        </Button>
      );
    case "outgoing":
      return (
        <Button variant="ghost" size="sm" disabled>
          <CheckIcon size={16} />
          Requested
        </Button>
      );
    case "incoming":
      return (
        <Button size="sm" disabled={busy} onClick={onAccept}>
          {busy ? <Spinner /> : null}
          Accept
        </Button>
      );
    case "friends":
      return (
        <Button variant="ghost" size="sm" disabled>
          <CheckIcon size={16} />
          Friends
        </Button>
      );
    default:
      return null;
  }
}

export function FriendsView() {
  const searchId = useId();
  const [query, setQuery] = useState("");
  const q = useDebouncedValue(query.trim(), SEARCH_DELAY_MS);
  const [search, setSearch] = useState<Search>({ q: "", results: [], error: null });
  const [lists, setLists] = useState<Lists>({ status: "loading" });
  const [listsAttempt, setListsAttempt] = useState(0);
  const [busy, setBusy] = useState<ReadonlySet<string>>(new Set());
  const [notice, setNotice] = useState<string | null>(null);

  // Search: only the answer for the latest query counts.
  useEffect(() => {
    if (!q) return;
    const controller = new AbortController();
    searchUsers(q, controller.signal)
      .then((results) => setSearch({ q, results, error: null }))
      .catch((error: unknown) => {
        if (controller.signal.aborted) return;
        setSearch({ q, results: [], error: message(error, "Search failed.") });
      });
    return () => controller.abort();
  }, [q]);

  useEffect(() => {
    const controller = new AbortController();
    Promise.all([listFriends(controller.signal), listRequests(controller.signal)])
      .then(([friends, requests]) => setLists({ status: "ready", friends, requests }))
      .catch((error: unknown) => {
        if (controller.signal.aborted) return;
        setLists((prev) => (prev.status === "ready" ? prev : { status: "error", message: message(error, "Couldn't load your friends.") }));
      });
    return () => controller.abort();
  }, [listsAttempt]);

  const reloadLists = useCallback(() => setListsAttempt((n) => n + 1), []);

  const setRelationship = useCallback((username: string, relationship: Relationship) => {
    setSearch((s) => ({ ...s, results: s.results.map((r) => (r.username === username ? { ...r, relationship } : r)) }));
  }, []);

  /** Run one friend action for a user: marks the row busy, reports failures, refreshes the lists. */
  const act = useCallback(
    async (username: string, run: () => Promise<Relationship>, failure: string) => {
      setBusy((b) => new Set(b).add(username));
      setNotice(null);
      try {
        setRelationship(username, await run());
      } catch (error) {
        setNotice(`${failure} ${message(error, "Try again.")}`);
      } finally {
        setBusy((b) => {
          const next = new Set(b);
          next.delete(username);
          return next;
        });
        reloadLists();
      }
    },
    [reloadLists, setRelationship],
  );

  const add = (u: string) => act(u, async () => ((await sendRequest(u)).status === "accepted" ? "friends" : "outgoing"), `Couldn't add @${u}.`);
  const accept = (u: string) => act(u, async () => (await acceptRequest(u), "friends"), `Couldn't accept @${u}.`);
  const decline = (u: string) => act(u, async () => (await declineRequest(u), "none"), `Couldn't decline @${u}.`);
  const cancel = (u: string) => act(u, async () => (await cancelRequest(u), "none"), `Couldn't cancel the request to @${u}.`);
  const unfriend = (u: string) => act(u, async () => (await removeFriend(u), "none"), `Couldn't remove @${u}.`);

  const typed = query.trim();
  const showResults = typed !== "";
  // Still typing (debounce pending) or waiting on the answer for the latest query.
  const searching = typed !== q || search.q !== q;

  return (
    <div className="flex flex-col gap-8">
      <header>
        <h1 className="font-display text-2xl font-bold tracking-tight">Friends</h1>
        <p className="mt-1 text-sm text-muted">Streaks are better together. Find people you know and keep each other going.</p>
      </header>

      <section aria-label="Search people" className="flex flex-col gap-3">
        <label htmlFor={searchId} className="px-1 text-xs font-semibold uppercase tracking-[0.08em] text-muted">
          Find people
        </label>
        <div className="relative">
          <SearchIcon size={18} className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-muted" />
          <input
            id={searchId}
            type="search"
            value={query}
            maxLength={20}
            autoComplete="off"
            autoCapitalize="none"
            spellCheck={false}
            placeholder="Search by name or username"
            onChange={(e) => setQuery(e.target.value)}
            className="min-h-12 w-full rounded-xl border border-line bg-surface pl-10 pr-4 text-base text-ink shadow-card placeholder:text-muted/70 hover:border-line-strong focus-visible:outline-2 focus-visible:outline-offset-0 focus-visible:outline-accent"
          />
        </div>
        {showResults ? (
          <div aria-live="polite">
            {searching ? (
              <p role="status" className="flex items-center gap-2 px-1 text-sm text-muted">
                <Spinner /> Searching…
              </p>
            ) : search.error ? (
              <p role="alert" className="px-1 text-sm text-danger">
                {search.error}
              </p>
            ) : search.results.length === 0 ? (
              <p className="px-1 text-sm text-muted">No one matches “{search.q}”.</p>
            ) : (
              <ul aria-label="Search results" className="divide-y divide-line overflow-hidden rounded-2xl border border-line bg-surface shadow-card">
                {search.results.map((r) => (
                  <li key={r.id}>
                    <UserRow user={r}>
                      <SearchAction relationship={r.relationship} busy={busy.has(r.username)} onAdd={() => void add(r.username)} onAccept={() => void accept(r.username)} />
                    </UserRow>
                  </li>
                ))}
              </ul>
            )}
          </div>
        ) : null}
      </section>

      {notice ? (
        <p role="alert" className="rounded-xl bg-danger-soft px-4 py-3 text-sm text-danger">
          {notice}
        </p>
      ) : null}

      {lists.status === "loading" ? <Loading label="Loading your friends…" /> : null}
      {lists.status === "error" ? (
        <ErrorPanel
          message={lists.message}
          onRetry={() => {
            setLists({ status: "loading" });
            reloadLists();
          }}
        />
      ) : null}

      {lists.status === "ready" ? (
        <>
          {lists.requests.incoming.length + lists.requests.outgoing.length > 0 ? (
            <section aria-labelledby="requests-label" className="flex flex-col gap-3">
              <SectionLabel id="requests-label">Requests</SectionLabel>
              <ul className="divide-y divide-line overflow-hidden rounded-2xl border border-line bg-surface shadow-card">
                {lists.requests.incoming.map((r) => (
                  <li key={`in-${r.user.id}`} aria-label={`Request from ${r.user.display_name}`}>
                    <UserRow user={r.user} meta="wants to be friends">
                      <Button size="sm" disabled={busy.has(r.user.username)} onClick={() => void accept(r.user.username)}>
                        Accept
                      </Button>
                      <Button variant="ghost" size="sm" disabled={busy.has(r.user.username)} onClick={() => void decline(r.user.username)}>
                        Decline
                      </Button>
                    </UserRow>
                  </li>
                ))}
                {lists.requests.outgoing.map((r) => (
                  <li key={`out-${r.user.id}`} aria-label={`Request to ${r.user.display_name}`}>
                    <UserRow user={r.user} meta="request sent">
                      <Button variant="ghost" size="sm" disabled={busy.has(r.user.username)} onClick={() => void cancel(r.user.username)}>
                        Cancel
                      </Button>
                    </UserRow>
                  </li>
                ))}
              </ul>
            </section>
          ) : null}

          <section aria-labelledby="friends-label" className="flex flex-col gap-3">
            <SectionLabel id="friends-label">
              Your friends{lists.friends.length > 0 ? ` · ${lists.friends.length}` : ""}
            </SectionLabel>
            {lists.friends.length === 0 ? (
              <div className="rounded-2xl border border-dashed border-line-strong px-6 py-8 text-center">
                <p className="font-display text-base font-semibold tracking-tight">No friends yet</p>
                <p className="mx-auto mt-1 max-w-xs text-sm text-muted">Search above for someone you know. Once they accept, you&apos;ll see each other&apos;s posts.</p>
              </div>
            ) : (
              <ul className="divide-y divide-line overflow-hidden rounded-2xl border border-line bg-surface shadow-card">
                {lists.friends.map((f) => (
                  <li key={f.user.id} aria-label={f.user.display_name}>
                    <UserRow
                      user={f.user}
                      meta={f.friend_streak.current > 0 ? `Best together: ${f.friend_streak.longest}` : "No streak together yet"}
                    >
                      <StreakBadge streak={f.friend_streak} size="sm" label="day friend streak" />
                      <ConfirmButton label="Remove" question={`Remove @${f.user.username}?`} confirmLabel="Remove" onConfirm={() => unfriend(f.user.username)} />
                    </UserRow>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </>
      ) : null}
    </div>
  );
}
