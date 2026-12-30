const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;

/** Compact age of a timestamp: "now", "5m", "3h", "2d", then "Dec 3" (or "Nov 20, 2025" in another year). */
export function relativeTime(iso: string, now: number = Date.now()): string {
  const then = Date.parse(iso);
  if (Number.isNaN(then)) return "";
  const diff = Math.max(0, now - then);
  if (diff < MIN) return "now";
  if (diff < HOUR) return `${Math.floor(diff / MIN)}m`;
  if (diff < DAY) return `${Math.floor(diff / HOUR)}h`;
  if (diff < 7 * DAY) return `${Math.floor(diff / DAY)}d`;
  const date = new Date(then);
  const sameYear = date.getFullYear() === new Date(now).getFullYear();
  return date.toLocaleDateString("en-US", { month: "short", day: "numeric", ...(sameYear ? {} : { year: "numeric" }) });
}

/** Full local date and time, for a tooltip. */
export function fullTime(iso: string): string {
  const then = Date.parse(iso);
  if (Number.isNaN(then)) return "";
  return new Date(then).toLocaleString("en-US", { dateStyle: "medium", timeStyle: "short" });
}

/** The YYYY-MM-DD calendar day of a timestamp in an IANA time zone (unknown zones: UTC). */
export function dayIn(iso: string, tz: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  try {
    const parts = new Intl.DateTimeFormat("en-US", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(date);
    const get = (type: string) => parts.find((p) => p.type === type)?.value ?? "";
    return `${get("year")}-${get("month")}-${get("day")}`;
  } catch {
    return date.toISOString().slice(0, 10);
  }
}

/** Whole days from `from` to `to` (both YYYY-MM-DD). */
function daysBetween(from: string, to: string): number {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / DAY);
}

/** A day header: "Today", "Yesterday", a weekday within the last week, then "Dec 23" (with the year when it differs). */
export function dayLabel(day: string, today: string): string {
  const diff = daysBetween(day, today);
  if (diff === 0) return "Today";
  if (diff === 1) return "Yesterday";
  const date = new Date(`${day}T12:00:00Z`);
  if (diff > 1 && diff < 7) return date.toLocaleDateString("en-US", { weekday: "long", timeZone: "UTC" });
  const sameYear = day.slice(0, 4) === today.slice(0, 4);
  return date.toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC", ...(sameYear ? {} : { year: "numeric" }) });
}

export type DayGroup<T> = { day: string; label: string; items: T[] };

/**
 * Split a newest-first list into runs by calendar day in `tz`. Order is kept; a day that appears
 * twice (out-of-order items) gets two groups rather than reordering anything.
 */
export function groupByDay<T extends { created_at: string }>(items: readonly T[], tz: string, now: number = Date.now()): DayGroup<T>[] {
  const today = dayIn(new Date(now).toISOString(), tz);
  const groups: DayGroup<T>[] = [];
  for (const item of items) {
    const day = dayIn(item.created_at, tz) || today;
    const last = groups[groups.length - 1];
    if (last && last.day === day) last.items.push(item);
    else groups.push({ day, label: dayLabel(day, today), items: [item] });
  }
  return groups;
}

/** Clock time in a time zone, e.g. "7:42 PM". */
export function clockTime(iso: string, tz: string): string {
  const then = Date.parse(iso);
  if (Number.isNaN(then)) return "";
  try {
    return new Date(then).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", timeZone: tz });
  } catch {
    return new Date(then).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", timeZone: "UTC" });
  }
}

/** The time shown on a post under a day header: relative within a day ("3h"), clock time after that. */
export function postTime(iso: string, tz: string, now: number = Date.now()): string {
  const then = Date.parse(iso);
  if (Number.isNaN(then)) return "";
  return now - then < DAY ? relativeTime(iso, now) : clockTime(iso, tz);
}

/** The stamp on a post in a list without day headers (a profile): "3h" within a day, else "Yesterday · 7:42 PM". */
export function postStamp(iso: string, tz: string, now: number = Date.now()): string {
  const then = Date.parse(iso);
  if (Number.isNaN(then)) return "";
  if (now - then < DAY) return relativeTime(iso, now);
  const today = dayIn(new Date(now).toISOString(), tz);
  return `${dayLabel(dayIn(iso, tz), today)} · ${clockTime(iso, tz)}`;
}
