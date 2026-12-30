import type { Streak } from "@/lib/api";
import { FlameIcon } from "./icons";
import { cx } from "./ui";

/** Flame + day count. The flame glows (and flickers gently) only while the streak is alive. */
export function StreakBadge({ streak, size = "md", label }: { streak: Streak; size?: "sm" | "md" | "lg"; label?: string }) {
  const lit = streak.alive && streak.current > 0;
  return (
    <span className="inline-flex items-center gap-1.5" title={label}>
      <span
        className={cx(
          "grid place-items-center rounded-full",
          size === "lg" ? "size-12" : size === "md" ? "size-9" : "size-7",
          lit ? "bg-accent-soft text-accent" : "bg-sunken text-muted",
        )}
      >
        <FlameIcon lit={lit} size={size === "lg" ? 26 : size === "md" ? 20 : 16} className={cx(lit && "origin-bottom animate-flame")} />
      </span>
      <span className={cx("font-display font-bold tabular-nums tracking-tight", size === "lg" ? "text-4xl" : size === "md" ? "text-xl" : "text-base")}>
        {streak.current}
      </span>
    </span>
  );
}
