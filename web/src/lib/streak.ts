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

/** The streak right after posting today, mirroring the server's rule (alive = posted today or yesterday). */
export function streakAfterPost(streak: Streak, today: string): Streak {
  if (streak.last_date === today) return streak;
  const current = (streak.alive ? streak.current : 0) + 1;
  return { current, longest: Math.max(streak.longest, current), alive: true, last_date: today };
}
