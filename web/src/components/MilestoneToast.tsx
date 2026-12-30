"use client";

import { useEffect } from "react";
import { milestoneLine } from "@/lib/streak";
import { CloseIcon, FlameIcon } from "./icons";

/** How long the milestone toast stays up on its own. */
export const TOAST_MS = 6000;

/**
 * A short celebration when your own post takes your streak to a milestone. It sits in a live region
 * the page always renders, so screen readers hear it; it closes itself after TOAST_MS or on ×.
 * Motion is a single rise-in, which prefers-reduced-motion turns off (globals.css).
 */
export function MilestoneToast({ days, onClose }: { days: number | null; onClose: () => void }) {
  useEffect(() => {
    if (days === null) return;
    const timer = setTimeout(onClose, TOAST_MS);
    return () => clearTimeout(timer);
  }, [days, onClose]);

  return (
    <div role="status" aria-live="polite" className="pointer-events-none fixed inset-x-4 bottom-24 z-50 flex justify-center sm:bottom-8">
      {days === null ? null : (
        <div
          data-testid="milestone-toast"
          className="pointer-events-auto flex w-full max-w-sm animate-toast-in items-center gap-3 rounded-2xl bg-ink py-3 pl-3 pr-2 text-canvas shadow-float"
        >
          <span aria-hidden="true" className="grid size-11 shrink-0 place-items-center rounded-xl bg-white/10">
            <span className="grid origin-bottom animate-flame-grow">
              <FlameIcon size={28} />
            </span>
          </span>
          <p className="min-w-0 flex-1 leading-snug">
            <span className="block font-display text-[17px] font-bold tracking-tight">{days} days in a row</span>
            <span className="block text-sm opacity-80">{milestoneLine(days)}</span>
          </p>
          <button
            type="button"
            aria-label="Dismiss"
            onClick={onClose}
            className="grid size-11 shrink-0 place-items-center rounded-xl opacity-70 transition-opacity hover:opacity-100 focus-visible:outline-canvas"
          >
            <CloseIcon size={18} />
          </button>
        </div>
      )}
    </div>
  );
}
