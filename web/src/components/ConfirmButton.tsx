"use client";

import type { ReactNode } from "react";
import { useEffect, useRef, useState } from "react";
import { Button, Spinner } from "./ui";

/**
 * A button that asks before it acts: the first press swaps it for a question with confirm and "Keep".
 * Escape or "Keep" backs out. `onConfirm` may return a promise; the confirm button shows progress meanwhile.
 */
export function ConfirmButton({
  label, question, confirmLabel, onConfirm, icon, labelHidden = false, questionFrom = "always",
}: {
  label: string;
  question: string;
  confirmLabel: string;
  onConfirm: () => Promise<void> | void;
  icon?: ReactNode;
  /** Show only the icon; the label stays as the accessible name. */
  labelHidden?: boolean;
  /** "sm": show the question text only from the sm breakpoint (tight rows); screen readers always get it. */
  questionFrom?: "always" | "sm";
}) {
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const confirmRef = useRef<HTMLButtonElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const wasAsking = useRef(false);
  const mounted = useRef(true);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  useEffect(() => {
    if (asking) confirmRef.current?.focus();
    else if (wasAsking.current) triggerRef.current?.focus();
    wasAsking.current = asking;
  }, [asking]);

  async function confirm() {
    setBusy(true);
    try {
      await onConfirm();
    } catch {
      // The caller reports errors; we just back out.
    } finally {
      if (mounted.current) {
        setBusy(false);
        setAsking(false);
      }
    }
  }

  if (!asking) {
    return (
      <Button ref={triggerRef} variant="ghost" size="sm" onClick={() => setAsking(true)} aria-label={labelHidden ? label : undefined}>
        {icon}
        {labelHidden ? null : label}
      </Button>
    );
  }

  return (
    <div
      role="group"
      aria-label={question}
      className="flex animate-rise flex-wrap items-center justify-end gap-1.5"
      onKeyDown={(e) => {
        if (e.key === "Escape" && !busy) setAsking(false);
      }}
    >
      <span className={questionFrom === "sm" ? "sr-only px-1 text-sm text-muted sm:not-sr-only" : "px-1 text-sm text-muted"}>{question}</span>
      <Button ref={confirmRef} variant="danger" size="sm" disabled={busy} onClick={confirm}>
        {busy ? <Spinner /> : null}
        {confirmLabel}
      </Button>
      <Button variant="ghost" size="sm" disabled={busy} onClick={() => setAsking(false)}>
        Keep
      </Button>
    </div>
  );
}
