import type { Streak } from "./api";

/** Today's date (YYYY-MM-DD) in an IANA time zone; unknown zones fall back to UTC. */
export function todayIn(tz: string, now: Date = new Date()): string {
  let parts: Intl.DateTimeFormatPart[];
  try {
    parts = new Intl.DateTimeFormat("en-US", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(now);
  } catch {
    return now.toISOString().slice(0, 10);
  }
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? "";
  return `${get("year")}-${get("month")}-${get("day")}`;
}

export type StreakNote = { tone: "safe" | "nudge" | "start"; text: string };

/** One gentle line under the streak count. */
export function streakNote(streak: Streak, today: string): StreakNote {
  if (streak.alive && streak.last_date === today) return { tone: "safe", text: "Today's in. Your streak is safe." };
  if (streak.alive && streak.current > 0) return { tone: "nudge", text: `Post today to keep your ${streak.current}-day streak` };
  if (streak.longest > 0) return { tone: "start", text: "Post today to start a new streak" };
  return { tone: "start", text: "Post your first win to start a streak" };
}

/** The same note in a few words, for the phone's one-row streak. */
export function shortStreakNote(streak: Streak, today: string): StreakNote {
  const full = streakNote(streak, today);
  const text = { safe: "Today's in", nudge: "Post today to keep it", start: streak.longest > 0 ? "Post to start a new one" : "Post a win to start" }[full.tone];
  return { tone: full.tone, text };
}

/** The streak right after posting today, mirroring the server's rule (alive = posted today or yesterday). */
export function streakAfterPost(streak: Streak, today: string): Streak {
  if (streak.last_date === today) return streak;
  const current = (streak.alive ? streak.current : 0) + 1;
  return { current, longest: Math.max(streak.longest, current), alive: true, last_date: today };
}

/** Streak lengths worth celebrating. Past the last one, every further year counts. */
export const MILESTONES = [7, 14, 30, 50, 100, 365] as const;

/** True when a streak of `days` has just reached a milestone. */
export function isMilestone(days: number): boolean {
  if (days <= 0) return false;
  return (MILESTONES as readonly number[]).includes(days) || (days > 365 && days % 365 === 0);
}

/** The next milestone above `days` (always greater than `days`). */
export function nextMilestone(days: number): number {
  const next = MILESTONES.find((m) => m > days);
  return next ?? (Math.floor(days / 365) + 1) * 365;
}

/** A YYYY-MM-DD date moved by `delta` days (calendar arithmetic, no time zone involved). */
export function addDays(date: string, delta: number): string {
  const [y, m, d] = date.split("-").map(Number) as [number, number, number];
  return new Date(Date.UTC(y, m - 1, d + delta)).toISOString().slice(0, 10);
}

export type StripDay = {
  date: string;
  /** One-letter weekday, e.g. "M". */
  letter: string;
  /** Full weekday, for screen readers. */
  weekday: string;
  done: boolean;
  today: boolean;
};

/**
 * The last 7 local days, oldest first, ending today. A day counts as done when one of `postedDates`
 * falls on it, or when the live streak covers it (the run of `current` days ending at `last_date`).
 * Days we know nothing about stay not-done: this never invents history.
 */
export function weekStrip(today: string, streak: Streak, postedDates: Iterable<string> = []): StripDay[] {
  const done = new Set(postedDates);
  if (streak.alive && streak.last_date && streak.current > 0) {
    for (let k = 0; k < Math.min(streak.current, 7); k++) done.add(addDays(streak.last_date, -k));
  }
  return Array.from({ length: 7 }, (_, i) => {
    const date = addDays(today, i - 6);
    const weekday = new Date(`${date}T12:00:00Z`).toLocaleDateString("en-US", { weekday: "long", timeZone: "UTC" });
    return { date, letter: weekday.charAt(0), weekday, done: done.has(date), today: date === today };
  });
}

/**
 * How far along `days` is toward the next milestone, 0..1, counted from day 0 (so 14 of 30 is about
 * half, matching "16 to go"). Past a year it counts within the current year.
 */
export function milestoneProgress(days: number): number {
  if (days <= 0) return 0;
  const next = nextMilestone(days);
  const from = days > 365 ? Math.floor(days / 365) * 365 : 0;
  return (days - from) / (next - from);
}

/** Whole days from `from` to `to` (both YYYY-MM-DD). */
function daysBetween(from: string, to: string): number {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);
}

/**
 * How long the live streak was on `date`, if `date` falls in its current run (the `current` days
 * ending at `last_date`); null for any day outside it, or when the streak isn't alive.
 */
export function streakOnDay(streak: Streak, date: string): number | null {
  if (!streak.alive || !streak.last_date || streak.current <= 0) return null;
  const back = daysBetween(date, streak.last_date);
  if (back < 0 || back >= streak.current) return null;
  return streak.current - back;
}

/**
 * The posts that took the live streak to a milestone: for each day of the current run whose count is
 * a milestone, the earliest of `posts` on that day. Returns post id -> streak length.
 */
export function milestonePosts(posts: ReadonlyArray<{ id: number; local_date: string; created_at: string }>, streak: Streak): Map<number, number> {
  const firstOfDay = new Map<string, { id: number; created_at: string }>();
  for (const p of posts) {
    if (p.id <= 0) continue; // optimistic posts aren't saved yet
    const days = streakOnDay(streak, p.local_date);
    if (days === null || !isMilestone(days)) continue;
    const seen = firstOfDay.get(p.local_date);
    if (!seen || p.created_at < seen.created_at) firstOfDay.set(p.local_date, p);
  }
  const out = new Map<number, number>();
  for (const [date, p] of firstOfDay) out.set(p.id, streakOnDay(streak, date)!);
  return out;
}

/** The milestone a post just reached, comparing the streak before and after it; null if none. */
export function reachedMilestone(before: Streak, after: Streak): number | null {
  const was = before.alive ? before.current : 0;
  return after.alive && after.current > was && isMilestone(after.current) ? after.current : null;
}

const MILESTONE_LINES: Record<number, string> = {
  7: "A full week. That's how habits start.",
  14: "Two weeks straight. You're on a roll.",
  30: "A whole month of showing up.",
  50: "Fifty days. Seriously impressive.",
  100: "Triple digits. Legendary.",
  365: "A full year, every single day.",
};

/** The one line that goes with a milestone. */
export function milestoneLine(days: number): string {
  return MILESTONE_LINES[days] ?? `${Math.round(days / 365)} years, every single day.`;
}
