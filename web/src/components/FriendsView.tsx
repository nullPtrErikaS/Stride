"use client";

import { useCallback, useEffect, useId, useRef, useState } from "react";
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
  // Only the answer to the latest lists request is shown.
  const listsSeq = useRef(0);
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

  /** (Re)load friends and requests. Resolves once the lists on screen are up to date (or failed). */
  const reloadLists = useCallback(async (signal?: AbortSignal) => {
    const seq = ++listsSeq.current;
    try {
      const [friends, requests] = await Promise.all([listFriends(signal), listRequests(signal)]);
      if (seq === listsSeq.current) setLists({ status: "ready", friends, requests });
    } catch (error) {
      if (signal?.aborted || seq !== listsSeq.current) return;
      setLists((prev) => (prev.status === "ready" ? prev : { status: "error", message: message(error, "Couldn't load your friends.") }));
    }
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    void reloadLists(controller.signal);
    return () => controller.abort();
  }, [reloadLists]);

  const setRelationship = useCallback((username: string, relationship: Relationship) => {
    setSearch((s) => ({ ...s, results: s.results.map((r) => (r.username === username ? { ...r, relationship } : r)) }));
  }, []);

  /**
   * Run one friend action for a user: marks the row busy, reports failures, refreshes the lists.
   * The row stays busy until the lists have reloaded, so its buttons can't be pressed twice.
   */
  const act = useCallback(
    async (username: string, run: () => Promise<Relationship>, failure: string) => {
      setBusy((b) => new Set(b).add(username));
      setNotice(null);
      try {
        setRelationship(username, await run());
      } catch (error) {
        setNotice(`${failure} ${message(error, "Try again.")}`);
      } finally {
        await reloadLists();
        setBusy((b) => {
          const next = new Set(b);
          next.delete(username);
          return next;
        });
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
  // What screen readers hear: a short summary, not the whole list.
  const count = search.results.length;
  const summary = searching ? "Searching…" : search.error ? "" : count === 0 ? `No one matches “${search.q}”.` : `${count} ${count === 1 ? "person" : "people"} found`;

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
            className="min-h-12 w-full rounded-xl border border-field-line bg-surface pl-10 pr-4 text-base text-ink shadow-card placeholder:text-muted hover:border-muted focus-visible:outline-2 focus-visible:outline-offset-0 focus-visible:outline-accent"
          />
        </div>
        {/* One live region that is always there: shown for "Searching…" and "No one matches", only read out for the count. */}
        <p role="status" data-testid="search-status" className={showResults && summary && (searching || count === 0) ? "flex items-center gap-2 px-1 text-sm text-muted" : "sr-only"}>
          {showResults && searching ? <Spinner /> : null}
          {showResults ? summary : ""}
        </p>
        {showResults ? (
          <div>
            {searching ? null : search.error ? (
              <p role="alert" className="px-1 text-sm text-danger">
                {search.error}
              </p>
            ) : count === 0 ? null : (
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
            void reloadLists();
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
                      <ConfirmButton
                        label="Remove"
                        question={`Remove @${f.user.username}?`}
                        questionFrom="sm"
                        confirmLabel="Remove"
                        onConfirm={() => unfriend(f.user.username)}
                      />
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
