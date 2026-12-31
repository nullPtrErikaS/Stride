import type { Streak } from "@/lib/api";
import { milestoneProgress, nextMilestone, weekStrip } from "@/lib/streak";
import { FlameIcon } from "./icons";
import { cx } from "./ui";

/** Flame + day count. The flame is two-tone while the streak is alive and grey once it isn't. */
export function StreakBadge({ streak, size = "md", label = "day streak" }: { streak: Streak; size?: "sm" | "md" | "lg"; label?: string }) {
  const lit = streak.alive && streak.current > 0;
  return (
    <span className="inline-flex items-center gap-1">
      <span className="sr-only">
        {streak.current} {label}
      </span>
      <FlameIcon aria-hidden="true" lit={lit} size={size === "lg" ? 30 : size === "md" ? 24 : 20} className={cx("shrink-0", lit && "origin-bottom animate-flame")} />
      <span
        aria-hidden="true"
        className={cx(
          "font-display font-bold tabular-nums tracking-tight",
          size === "lg" ? "text-3xl" : size === "md" ? "text-xl" : "text-lg",
          !lit && "text-muted",
        )}
      >
        {streak.current}
      </span>
    </span>
  );
}

/** The last 7 local days as dots: done days filled, today ringed. Never shows days we know nothing about as done. */
export function WeekStrip({ today, streak, postedDates, wide = false }: { today: string; streak: Streak; postedDates?: Iterable<string>; wide?: boolean }) {
  const days = weekStrip(today, streak, postedDates);
  const count = days.filter((d) => d.done).length;
  return (
    <ol aria-label={`Last 7 days: posted on ${count} of 7`} data-testid="week-strip" className={cx("grid grid-cols-7 gap-1.5", wide ? "w-full sm:gap-3" : "max-w-sm")}>
      {days.map((d) => (
        <li key={d.date} className="flex flex-col items-center gap-1">
          <span
            aria-hidden="true"
            className={cx(
              "grid size-8 place-items-center rounded-full text-[11px] font-bold sm:size-9",
              wide && "sm:size-10 sm:text-xs",
              d.done ? "bg-accent-fill text-on-accent" : "bg-sunken text-muted ring-1 ring-line",
              d.today && "ring-2 ring-accent ring-offset-2 ring-offset-surface",
            )}
          >
            {d.letter}
          </span>
          <span className="sr-only">
            {d.weekday}
            {d.today ? " (today)" : ""}: {d.done ? "posted" : "no post"}
          </span>
        </li>
      ))}
    </ol>
  );
}

/**
 * The streak hero: a big flame and number, the 7-day strip, and "Longest N · Next milestone M".
 * `note` is one line under the number (safe / nudge / start).
 */
export function StreakHero({
  streak, today, postedDates, note, title = "day streak", className, celebrate = false, wideStrip = false,
}: {
  streak: Streak;
  today: string;
  postedDates?: Iterable<string>;
  note?: { text: string; tone: "safe" | "nudge" | "start" } | null;
  /** Visible label next to the number; screen readers hear "N day streak". */
  title?: string;
  className?: string;
  /** Replays the flame's grow animation when the count goes up (keyed on the count). */
  celebrate?: boolean;
  /** Spread the 7 days across the card (a wide card, like the profile's). */
  wideStrip?: boolean;
}) {
  const lit = streak.alive && streak.current > 0;
  const next = nextMilestone(streak.current);
  return (
    <section aria-label="Your streak" className={cx("rounded-3xl bg-surface p-5 shadow-card ring-1 ring-line/80", className)}>
      <div className="flex items-center gap-3">
        <span
          aria-hidden="true"
          className={cx("grid size-16 shrink-0 place-items-center rounded-2xl", lit ? "bg-accent-soft" : "bg-sunken")}
        >
          <span key={celebrate ? streak.current : 0} className={cx("grid", celebrate && "origin-bottom animate-flame-grow")}>
            <FlameIcon lit={lit} size={44} className={cx(lit && "origin-bottom animate-flame")} />
          </span>
        </span>
        <div className="min-w-0 flex-1">
          <p className="flex items-baseline gap-2">
            <span className="sr-only">
              {streak.current} day streak
            </span>
            <span aria-hidden="true" className={cx("font-display text-5xl font-extrabold leading-none tabular-nums tracking-tight", !lit && "text-muted")}>
              {streak.current}
            </span>
            <span aria-hidden="true" className="text-base font-semibold text-ink">
              {title}
            </span>
          </p>
          {note ? (
            <p data-testid="streak-note" className={cx("mt-1.5 text-sm leading-snug", note.tone === "nudge" ? "font-semibold text-accent" : "text-muted")}>
              {note.text}
            </p>
          ) : null}
        </div>
      </div>
      <div className="mt-4">
        <WeekStrip today={today} streak={streak} postedDates={postedDates} wide={wideStrip} />
      </div>
      <div className="mt-4 border-t border-line pt-3">
        <p className="flex items-center gap-x-2 whitespace-nowrap text-[13px] text-muted">
          <span>Longest {streak.longest}</span>
          <span aria-hidden="true">·</span>
          <span>
            Next milestone <span className="font-semibold text-ink">{next}</span>
            <span className="sr-only"> days</span>
          </span>
          <span className="ml-auto font-medium text-ink">{next - streak.current} to go</span>
        </p>
        {/* Progress toward the next milestone: anticipation, not pressure. */}
        <div aria-hidden="true" className="mt-2 h-1.5 overflow-hidden rounded-full bg-sunken ring-1 ring-line">
          <div
            className={cx("h-full rounded-full", lit ? "bg-accent-fill" : "bg-line-strong")}
            style={{ width: `${Math.round(milestoneProgress(lit ? streak.current : 0) * 100)}%` }}
          />
        </div>
      </div>
    </section>
  );
}

/** Seven small dots for the last 7 days (done filled, today ringed): the compact hero's strip. */
export function MiniStrip({ today, streak, postedDates }: { today: string; streak: Streak; postedDates?: Iterable<string> }) {
  const days = weekStrip(today, streak, postedDates);
  const count = days.filter((d) => d.done).length;
  return (
    <ol aria-label={`This week: posted on ${count} of 7 days`} data-testid="mini-strip" className="flex items-center gap-[3px]">
      {days.map((d) => (
        <li
          key={d.date}
          aria-hidden="true"
          className={cx(
            "size-2.5 rounded-full",
            d.done ? "bg-accent-fill" : "bg-line",
            d.today && "ring-2 ring-accent/35 ring-offset-1 ring-offset-surface",
          )}
        />
      ))}
    </ol>
  );
}

/**
 * The phone feed's one-row streak: flame, count, a short note and the mini strip. The full hero
 * (longest, next milestone) lives on the profile and the desktop rail.
 */
export function StreakCompact({
  streak, today, postedDates, note,
}: {
  streak: Streak;
  today: string;
  postedDates?: Iterable<string>;
  note: { text: string; tone: "safe" | "nudge" | "start" };
}) {
  const lit = streak.alive && streak.current > 0;
  return (
    <div data-testid="streak-compact" className="flex min-w-0 flex-1 items-center gap-2.5">
      <span aria-hidden="true" className={cx("grid size-10 shrink-0 place-items-center rounded-xl", lit ? "bg-accent-soft" : "bg-sunken")}>
        <span key={streak.current} className="grid origin-bottom animate-flame-grow">
          <FlameIcon lit={lit} size={26} className={cx(lit && "origin-bottom animate-flame")} />
        </span>
      </span>
      <p className="min-w-0 leading-tight">
        <span className="flex items-baseline gap-1">
          <span className={cx("font-display text-[22px] font-extrabold tabular-nums tracking-tight", !lit && "text-muted")}>{streak.current}</span>
          <span className="whitespace-nowrap text-[13px] font-semibold">day streak</span>
        </span>
        <span data-testid="compact-note" className={cx("block truncate text-xs", note.tone === "nudge" ? "font-semibold text-accent" : "text-muted")}>
          {note.text}
        </span>
      </p>
      <span className="ml-auto shrink-0 pl-1">
        <MiniStrip today={today} streak={streak} postedDates={postedDates} />
      </span>
    </div>
  );
}
