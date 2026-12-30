"use client";

import { useEffect, useId, useRef, useState, type FormEvent, type KeyboardEvent, type ReactNode } from "react";
import { ApiError } from "@/lib/api";
import { CheckIcon, PlusIcon } from "./icons";
import { Button, Spinner, cx } from "./ui";

export const MAX_POST = 280;

/** Length the way the API counts it: Unicode code points, after trimming. */
export function postLength(text: string): number {
  return [...text.trim()].length;
}

/**
 * The "What did you get done today?" box. `onPost` does the optimistic insert and the API call;
 * if it throws, the text stays so nothing is lost.
 *
 * Once today is in (`postedToday`), the box folds into a "Today's in · Add another" row. It never
 * folds while it holds text, and it folds again after each successful post.
 */
export function Composer({
  onPost, postedToday = false, lead,
}: {
  onPost: (text: string) => Promise<void>;
  postedToday?: boolean;
  /**
   * Phone only (hidden from lg): a row shown above the box, and in place of "Today's in" once folded,
   * so the streak and the composer share one compact card.
   */
  lead?: ReactNode;
}) {
  const id = useId();
  const [text, setText] = useState("");
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [expanded, setExpanded] = useState(false);
  const areaRef = useRef<HTMLTextAreaElement>(null);
  const addRef = useRef<HTMLButtonElement>(null);
  const showForm = !postedToday || expanded || text !== "" || sending || error !== null;
  // Where focus should go once the form shows or hides: set by "Add another" and by a successful post.
  const focusNext = useRef<"area" | "add" | null>(null);

  useEffect(() => {
    if (focusNext.current === "area" && showForm) areaRef.current?.focus();
    else if (focusNext.current === "add" && !showForm) addRef.current?.focus();
    else return;
    focusNext.current = null;
  }, [showForm]);
  const length = postLength(text);
  const over = length > MAX_POST;
  const remaining = MAX_POST - length;
  const canSend = length > 0 && !over && !sending;

  async function submit(event?: FormEvent) {
    event?.preventDefault();
    if (!canSend) return;
    setSending(true);
    setError(null);
    let posted = false;
    try {
      await onPost(text.trim());
      setText("");
      setExpanded(false);
      posted = true;
    } catch (err) {
      setError(err instanceof ApiError ? err.detail : "Couldn't post that. Try again.");
    } finally {
      setSending(false);
      // After a post the box folds (today is in), so focus goes to "Add another"; otherwise stay in the box.
      if (posted) focusNext.current = "add";
      areaRef.current?.focus();
    }
  }

  if (!showForm) {
    return (
      <div data-testid="composer-done" className="flex items-center gap-3">
        {lead ? <div className="flex min-w-0 flex-1 lg:hidden">{lead}</div> : null}
        <div className={cx("min-w-0 flex-1 items-center gap-3", lead ? "hidden lg:flex" : "flex")}>
          <span aria-hidden="true" className="grid size-10 shrink-0 place-items-center rounded-full bg-accent-fill text-on-accent">
            <CheckIcon size={20} strokeWidth={2.5} />
          </span>
          <div className="min-w-0 flex-1 leading-tight">
            <p className="font-display text-[17px] font-semibold tracking-tight">Today&apos;s in</p>
            <p className="mt-0.5 text-sm text-muted">Got more done?</p>
          </div>
        </div>
        <Button
          ref={addRef}
          variant="secondary"
          size="sm"
          aria-label="Add another"
          className={lead ? "max-lg:px-2.5" : undefined}
          onClick={() => {
            focusNext.current = "area";
            setExpanded(true);
          }}
        >
          <PlusIcon size={16} />
          {lead ? (
            <>
              <span className="lg:hidden">Add</span>
              <span className="hidden lg:inline">Add another</span>
            </>
          ) : (
            "Add another"
          )}
        </Button>
      </div>
    );
  }

  function onKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
      event.preventDefault();
      void submit();
    }
  }

  return (
    <form onSubmit={submit} aria-busy={sending} className="flex flex-col gap-3">
      {lead ? <div className="-mx-1 mb-1 flex border-b border-line px-1 pb-3.5 lg:hidden">{lead}</div> : null}
      <label htmlFor={`${id}-text`} className="font-display text-lg font-semibold tracking-tight">
        {postedToday ? "What else did you get done?" : "What did you get done today?"}
      </label>
      <textarea
        ref={areaRef}
        id={`${id}-text`}
        value={text}
        onChange={(e) => {
          setText(e.target.value);
          if (error) setError(null);
        }}
        onKeyDown={onKeyDown}
        readOnly={sending}
        rows={3}
        placeholder="Finished the problem set, ran 3 miles, called grandma…"
        aria-invalid={over || undefined}
        aria-describedby={cx(`${id}-count`, error && `${id}-error`)}
        className={cx(
          "w-full resize-none rounded-xl border bg-sunken px-4 py-3 text-[15px] leading-relaxed text-ink placeholder:text-muted",
          "transition-colors focus-visible:bg-surface focus-visible:outline-2 focus-visible:outline-offset-0 focus-visible:outline-accent",
          over ? "border-danger" : "border-field-line hover:border-muted",
          sending && "opacity-70",
        )}
      />
      {error ? (
        <p id={`${id}-error`} role="alert" className="text-sm text-danger">
          {error}
        </p>
      ) : null}
      <div className="flex items-center justify-between gap-3">
        <p id={`${id}-count`} className="text-xs text-muted">
          <span data-testid="post-counter" className={cx("tabular-nums font-medium", over ? "text-danger" : remaining <= 20 && "text-accent")}>
            {length}/{MAX_POST}
          </span>
          <span className="sr-only"> characters. </span>
          <span className="hidden sm:inline"> · Ctrl or ⌘ + Enter to post</span>
        </p>
        <span className="sr-only" aria-live="polite">
          {over ? `${-remaining} characters over the limit` : remaining <= 20 ? `${remaining} characters left` : ""}
        </span>
        {postedToday && text === "" && !sending ? (
          <Button
            variant="ghost"
            size="sm"
            className="ml-auto"
            onClick={() => {
              focusNext.current = "add";
              setError(null);
              setExpanded(false);
            }}
          >
            Cancel
          </Button>
        ) : null}
        <Button type="submit" disabled={!canSend}>
          {sending ? <Spinner /> : null}
          {sending ? "Posting…" : "Post"}
        </Button>
      </div>
    </form>
  );
}
