"use client";

import { useCallback, useEffect, useId, useRef, useState } from "react";
import {
  ApiError, acceptRequest, cancelRequest, declineRequest, listFriends, listRequests, removeFriend, searchUsers, sendRequest,
  type Friend, type FriendRequests, type Relationship, type UserSearchItem,
} from "@/lib/api";
import { rankFriends } from "@/lib/friends";
import { useDebouncedValue } from "@/lib/use-debounce";
import { useActionMenu } from "./ActionMenu";
import { CheckIcon, FlameIcon, PlusIcon, SearchIcon, UserMinusIcon } from "./icons";
import { UserRow } from "./UserRow";
import { Button, ErrorPanel, Loading, SectionLabel, Spinner, cx } from "./ui";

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

/** The shared streak, the row's main element: flame and days (and the best run). Nothing when there is none. */
function SharedStreak({ friend }: { friend: Friend }) {
  const { current, longest, alive } = friend.friend_streak;
  if (!alive || current === 0) return null;
  return (
    <span className="flex flex-col items-end leading-none">
      <span className="flex items-center gap-1">
        <span className="sr-only">{current} day friend streak</span>
        <FlameIcon size={22} className="origin-bottom animate-flame" />
        <span aria-hidden="true" className="font-display text-2xl font-extrabold tabular-nums tracking-tight">
          {current}
        </span>
      </span>
      <span className="mt-1 text-[11px] font-medium text-muted">Best {longest}</span>
    </span>
  );
}

/** Under the name when there's no shared streak: the same invitation the rail and profile use. */
function StartTogether({ friend }: { friend: Friend }) {
  const { current, alive } = friend.friend_streak;
  if (alive && current > 0) return null;
  return (
    <span className="inline-flex items-center gap-1 text-xs font-medium text-muted">
      <span className="sr-only">0 day friend streak. </span>
      <FlameIcon lit={false} size={14} />
      Start a streak together
    </span>
  );
}

function FriendRow({ friend, onRemove }: { friend: Friend; onRemove: () => Promise<void> }) {
  const u = friend.user.username;
  const menu = useActionMenu({
    label: `Options for @${u}`,
    actions: [
      {
        label: "Remove friend",
        danger: true,
        icon: <UserMinusIcon size={18} />,
        confirm: { question: `Remove @${u}?`, confirmLabel: "Remove", onConfirm: onRemove },
      },
    ],
  });
  return (
    <>
      <UserRow user={friend.user} below={<StartTogether friend={friend} />}>
        <SharedStreak friend={friend} />
        <span className="-mr-2">{menu.trigger}</span>
      </UserRow>
      {menu.panel ? <div className="px-3 pb-3 sm:px-4">{menu.panel}</div> : null}
    </>
  );
}

export function FriendsView() {
  const searchId = useId();
  const [query, setQuery] = useState("");
  const searchRef = useRef<HTMLInputElement>(null);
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

  const card = "overflow-hidden rounded-3xl bg-surface shadow-card ring-1 ring-line/80";

  return (
    // Phone: one column. From lg: search and friends on the left, requests and a short explainer in a rail.
    <div className="flex flex-col gap-8 lg:grid lg:grid-cols-[minmax(0,1fr)_20rem] lg:grid-rows-[auto_auto_1fr] lg:items-start lg:gap-x-8 lg:gap-y-6 lg:[grid-template-areas:'head_rail'_'search_rail'_'friends_rail']">
      <header className="lg:[grid-area:head]">
        <h1 className="font-display text-3xl font-extrabold tracking-tight">Friends</h1>
        <p className="mt-1 text-sm text-muted">Streaks are better together. Find people you know and keep each other going.</p>
      </header>

      <section aria-label="Search people" className="flex flex-col gap-3 lg:[grid-area:search]">
        <label htmlFor={searchId} className="px-1 font-display text-[15px] font-semibold tracking-tight">
          Find people
        </label>
        <div className="relative">
          <SearchIcon size={18} className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-muted" />
          <input
            ref={searchRef}
            id={searchId}
            type="search"
            value={query}
            maxLength={20}
            autoComplete="off"
            autoCapitalize="none"
            spellCheck={false}
            placeholder="Search by name or username"
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Escape" && query) setQuery("");
            }}
            className="min-h-12 w-full rounded-xl border border-field-line bg-surface pl-10 pr-12 text-base text-ink shadow-card placeholder:text-muted hover:border-muted focus-visible:outline-2 focus-visible:outline-offset-0 focus-visible:outline-accent"
          />
          {query ? (
            <button
              type="button"
              aria-label="Clear search"
              onClick={() => {
                setQuery("");
                searchRef.current?.focus();
              }}
              className="absolute right-1 top-1/2 flex size-11 -translate-y-1/2 items-center justify-center rounded-full text-muted hover:text-ink focus-visible:outline-2 focus-visible:outline-accent"
            >
              <svg aria-hidden="true" viewBox="0 0 20 20" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
                <path d="M5 5l10 10M15 5L5 15" />
              </svg>
            </button>
          ) : null}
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
              <ul aria-label="Search results" className={cx("divide-y divide-line", card)}>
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

      {lists.status === "ready" && lists.requests.incoming.length + lists.requests.outgoing.length > 0 ? (
        <section aria-labelledby="requests-label" className="flex flex-col gap-3 lg:sticky lg:top-24 lg:[grid-area:rail]">
          <SectionLabel id="requests-label">
            Requests
            {lists.requests.incoming.length > 0 ? (
              <span className="ml-2 inline-grid min-w-5 place-items-center rounded-full bg-accent-fill px-1.5 text-xs font-bold text-on-accent">
                {lists.requests.incoming.length}
              </span>
            ) : null}
          </SectionLabel>
          <ul className={cx("divide-y divide-line", card)}>
            {lists.requests.incoming.map((r) => (
              <li key={`in-${r.user.id}`} aria-label={`Request from ${r.user.display_name}`}>
                <UserRow user={r.user} meta="wants to be friends" stackActions>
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
      ) : (
        <aside aria-label="How shared streaks work" className="hidden rounded-3xl bg-surface p-5 shadow-card ring-1 ring-line/80 lg:sticky lg:top-24 lg:block lg:[grid-area:rail]">
          <FlameIcon size={28} />
          <p className="mt-2 font-display text-[15px] font-semibold tracking-tight">How shared streaks work</p>
          <p className="mt-1 text-sm leading-relaxed text-muted">
            A day counts when you and a friend both post. Keep it going together; your best run shows under the count.
          </p>
        </aside>
      )}

      <div className="flex flex-col gap-4 lg:[grid-area:friends]">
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
          <section aria-labelledby="friends-label" className="flex flex-col gap-3">
            <SectionLabel id="friends-label">
              Your friends{lists.friends.length > 0 ? ` · ${lists.friends.length}` : ""}
            </SectionLabel>
            {lists.friends.length === 0 ? (
              <div className="rounded-3xl border border-dashed border-line-strong px-6 py-8 text-center">
                <p className="font-display text-base font-semibold tracking-tight">No friends yet</p>
                <p className="mx-auto mt-1 max-w-xs text-sm text-muted">Search above for someone you know. Once they accept, you&apos;ll see each other&apos;s posts.</p>
              </div>
            ) : (
              <ul className={cx("divide-y divide-line", card)}>
                {rankFriends(lists.friends).map((f) => (
                  <li key={f.user.id} aria-label={f.user.display_name}>
                    <FriendRow friend={f} onRemove={() => unfriend(f.user.username)} />
                  </li>
                ))}
              </ul>
            )}
          </section>
        ) : null}
      </div>
    </div>
  );
}
