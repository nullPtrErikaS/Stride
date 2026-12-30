"use client";

import Link from "next/link";
import { useCallback, useEffect, useId, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { MoreIcon } from "./icons";
import { Button, Spinner, cx } from "./ui";

export type Confirm = { question: string; confirmLabel: string; onConfirm: () => Promise<void> | void };

export type MenuAction = { label: string; icon?: ReactNode; danger?: boolean } & (
  | { onSelect: () => void; href?: never; confirm?: never }
  | { href: string; onSelect?: never; confirm?: never }
  /** Asks first: picking it swaps the menu for an inline question with the confirm button and "Keep". */
  | { confirm: Confirm; onSelect?: never; href?: never }
);

type Options = {
  /** Accessible name of the trigger and the menu, e.g. "Post options". */
  label: string;
  actions: MenuAction[];
  /** What the trigger shows (default: ⋯). */
  triggerContent?: ReactNode;
  triggerClassName?: string;
  /** Which edge of the trigger the menu lines up with. */
  align?: "start" | "end";
};

/**
 * A ⋯ button with a small menu (WAI-ARIA menu button: arrows, Home/End, Escape, Tab closes).
 * Returns two pieces so the caller can place them: `trigger` (button + menu) and `panel`, the inline
 * "Delete this post? Delete / Keep" question that a `confirm` action opens. The panel takes focus on its
 * confirm button; Keep or Escape closes it and focus goes back to the trigger.
 */
export function useActionMenu({ label, actions, triggerContent, triggerClassName, align = "end" }: Options) {
  const menuId = useId();
  const [open, setOpen] = useState(false);
  const [asking, setAsking] = useState<Confirm | null>(null);
  const [busy, setBusy] = useState(false);
  const [active, setActive] = useState(0);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const confirmRef = useRef<HTMLButtonElement>(null);
  const items = useRef<Array<HTMLElement | null>>([]);
  const wasAsking = useRef(false);
  const mounted = useRef(true);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  // Focus the highlighted item while the menu is open.
  useEffect(() => {
    if (open) items.current[active]?.focus();
  }, [open, active]);

  // Close on a press anywhere outside the trigger and menu.
  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      const target = e.target as Node;
      if (!menuRef.current?.contains(target) && !triggerRef.current?.contains(target)) setOpen(false);
    };
    document.addEventListener("pointerdown", onDown);
    return () => document.removeEventListener("pointerdown", onDown);
  }, [open]);

  // The question takes focus on its confirm button; when it closes, focus goes back to the trigger.
  useEffect(() => {
    if (asking) confirmRef.current?.focus();
    else if (wasAsking.current) triggerRef.current?.focus();
    wasAsking.current = asking !== null;
  }, [asking]);

  const openAt = useCallback((index: number) => {
    setActive(index);
    setOpen(true);
  }, []);

  const close = useCallback((refocus: boolean) => {
    setOpen(false);
    if (refocus) triggerRef.current?.focus();
  }, []);

  function choose(action: MenuAction) {
    setOpen(false);
    if (action.confirm) setAsking(action.confirm);
    else {
      triggerRef.current?.focus();
      action.onSelect?.();
    }
  }

  function onTriggerKey(e: KeyboardEvent<HTMLButtonElement>) {
    if (e.key === "ArrowDown" || e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      openAt(0);
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      openAt(actions.length - 1);
    }
  }

  function onMenuKey(e: KeyboardEvent<HTMLDivElement>) {
    const last = actions.length - 1;
    const moves: Record<string, number> = {
      ArrowDown: active === last ? 0 : active + 1,
      ArrowUp: active === 0 ? last : active - 1,
      Home: 0,
      End: last,
    };
    if (e.key in moves) {
      e.preventDefault();
      setActive(moves[e.key]!);
    } else if (e.key === "Escape") {
      e.preventDefault();
      close(true);
    } else if (e.key === "Tab") {
      close(false);
    }
  }

  async function confirm() {
    if (!asking) return;
    setBusy(true);
    try {
      await asking.onConfirm();
    } catch {
      // The caller reports errors; we just back out.
    } finally {
      if (mounted.current) {
        setBusy(false);
        setAsking(null);
      }
    }
  }

  const itemClass = (danger?: boolean) =>
    cx(
      "flex min-h-11 w-full items-center gap-2.5 rounded-lg px-3 text-left text-sm font-medium outline-none",
      "focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent",
      danger ? "text-danger hover:bg-danger-soft focus:bg-danger-soft" : "text-ink hover:bg-sunken focus:bg-sunken",
    );

  const trigger = (
    <div className="relative">
      <button
        ref={triggerRef}
        type="button"
        aria-label={label}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        onClick={() => (open ? setOpen(false) : openAt(0))}
        onKeyDown={onTriggerKey}
        className={cx(
          "inline-grid min-h-11 min-w-11 place-items-center rounded-xl text-muted transition-colors hover:bg-sunken hover:text-ink aria-expanded:bg-sunken aria-expanded:text-ink",
          triggerClassName,
        )}
      >
        {triggerContent ?? <MoreIcon size={20} />}
      </button>
      {open ? (
        <div
          ref={menuRef}
          id={menuId}
          role="menu"
          aria-label={label}
          onKeyDown={onMenuKey}
          className={cx(
            "absolute top-full z-40 mt-1 min-w-44 origin-top animate-menu-in rounded-2xl border border-line bg-surface p-1 shadow-float",
            align === "end" ? "right-0" : "left-0",
          )}
        >
          {actions.map((action, i) =>
            action.href ? (
              <Link
                key={action.label}
                ref={(el) => {
                  items.current[i] = el;
                }}
                role="menuitem"
                tabIndex={-1}
                href={action.href}
                onClick={() => setOpen(false)}
                className={itemClass(action.danger)}
              >
                {action.icon}
                {action.label}
              </Link>
            ) : (
              <button
                key={action.label}
                ref={(el) => {
                  items.current[i] = el;
                }}
                type="button"
                role="menuitem"
                tabIndex={-1}
                onClick={() => choose(action)}
                className={itemClass(action.danger)}
              >
                {action.icon}
                {action.label}
              </button>
            ),
          )}
        </div>
      ) : null}
    </div>
  );

  const panel = asking ? (
    <div
      role="group"
      aria-label={asking.question}
      className="flex animate-rise flex-wrap items-center justify-end gap-1.5 rounded-xl bg-sunken px-2 py-1.5"
      onKeyDown={(e) => {
        if (e.key === "Escape" && !busy) setAsking(null);
      }}
    >
      <span className="mr-auto px-1.5 text-sm font-medium text-ink">{asking.question}</span>
      <Button ref={confirmRef} variant="danger" size="sm" disabled={busy} onClick={() => void confirm()}>
        {busy ? <Spinner /> : null}
        {asking.confirmLabel}
      </Button>
      <Button variant="ghost" size="sm" disabled={busy} onClick={() => setAsking(null)}>
        Keep
      </Button>
    </div>
  ) : null;

  return { trigger, panel, asking: asking !== null };
}
