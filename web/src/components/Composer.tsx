"use client";

import { useId, useRef, useState, type FormEvent, type KeyboardEvent } from "react";
import { ApiError } from "@/lib/api";
import { Button, Spinner, cx } from "./ui";

export const MAX_POST = 280;

/** Length the way the API counts it: Unicode code points, after trimming. */
export function postLength(text: string): number {
  return [...text.trim()].length;
}

/**
 * The "What did you get done today?" box. `onPost` does the optimistic insert and the API call;
 * if it throws, the text stays so nothing is lost.
 */
export function Composer({ onPost }: { onPost: (text: string) => Promise<void> }) {
  const id = useId();
  const [text, setText] = useState("");
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const areaRef = useRef<HTMLTextAreaElement>(null);
  const length = postLength(text);
  const over = length > MAX_POST;
  const remaining = MAX_POST - length;
  const canSend = length > 0 && !over && !sending;

  async function submit(event?: FormEvent) {
    event?.preventDefault();
    if (!canSend) return;
    setSending(true);
    setError(null);
    try {
      await onPost(text.trim());
      setText("");
    } catch (err) {
      setError(err instanceof ApiError ? err.detail : "Couldn't post that. Try again.");
    } finally {
      setSending(false);
      areaRef.current?.focus();
    }
  }

  function onKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
      event.preventDefault();
      void submit();
    }
  }

  return (
    <form onSubmit={submit} aria-busy={sending} className="flex flex-col gap-3">
      <label htmlFor={`${id}-text`} className="font-display text-lg font-semibold tracking-tight">
        What did you get done today?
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
          "w-full resize-none rounded-xl border bg-sunken px-4 py-3 text-[15px] leading-relaxed text-ink placeholder:text-muted/70",
          "transition-colors focus-visible:bg-surface focus-visible:outline-2 focus-visible:outline-offset-0 focus-visible:outline-accent",
          over ? "border-danger" : "border-line hover:border-line-strong",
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
        <Button type="submit" disabled={!canSend}>
          {sending ? <Spinner /> : null}
          {sending ? "Posting…" : "Post"}
        </Button>
      </div>
    </form>
  );
}
