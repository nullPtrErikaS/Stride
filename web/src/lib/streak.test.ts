import { describe, expect, it } from "vitest";
import type { Streak } from "./api";
import { streakAfterPost, streakNote, todayIn } from "./streak";

const s = (current: number, longest: number, alive: boolean, last_date: string | null): Streak => ({ current, longest, alive, last_date });

describe("todayIn", () => {
  const now = new Date("2026-12-31T03:30:00Z");
  it("uses the user's time zone", () => {
    expect(todayIn("UTC", now)).toBe("2026-12-31");
    expect(todayIn("America/Chicago", now)).toBe("2026-12-30");
    expect(todayIn("Asia/Tokyo", now)).toBe("2026-12-31");
  });
  it("falls back to UTC for an unknown zone", () => {
    expect(todayIn("Mars/Base", now)).toBe("2026-12-31");
  });
});

describe("streakNote", () => {
  const today = "2026-12-30";
  it("is calm when today is already in", () => {
    expect(streakNote(s(4, 9, true, today), today)).toEqual({ tone: "safe", text: "Today's in. Your streak is safe." });
  });
  it("nudges when the streak would break today", () => {
    expect(streakNote(s(4, 9, true, "2026-12-29"), today)).toEqual({ tone: "nudge", text: "Post today to keep your 4-day streak" });
    expect(streakNote(s(1, 1, true, "2026-12-29"), today).text).toBe("Post today to keep your 1-day streak");
  });
  it("invites a restart or a first post", () => {
    expect(streakNote(s(0, 6, false, "2026-12-20"), today)).toEqual({ tone: "start", text: "Post today to start a new streak" });
    expect(streakNote(s(0, 0, false, null), today)).toEqual({ tone: "start", text: "Post your first win to start a streak" });
  });
});

describe("streakAfterPost", () => {
  const today = "2026-12-30";
  it("extends a live streak from yesterday", () => {
    expect(streakAfterPost(s(4, 4, true, "2026-12-29"), today)).toEqual(s(5, 5, true, today));
  });
  it("leaves a streak alone when today is already in", () => {
    const streak = s(4, 9, true, today);
    expect(streakAfterPost(streak, today)).toBe(streak);
  });
  it("starts over after a gap, keeping the longest", () => {
    expect(streakAfterPost(s(0, 6, false, "2026-12-20"), today)).toEqual(s(1, 6, true, today));
    expect(streakAfterPost(s(0, 0, false, null), today)).toEqual(s(1, 1, true, today));
  });
});
