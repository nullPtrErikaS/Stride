import { describe, expect, it } from "vitest";
import type { Streak } from "./api";
import { addDays, isMilestone, milestoneLine, milestonePosts, milestoneProgress, nextMilestone, reachedMilestone, streakOnDay, weekStrip } from "./streak";

const s = (current: number, longest: number, alive: boolean, last_date: string | null): Streak => ({ current, longest, alive, last_date });

describe("milestones", () => {
  it.each([
    [0, 7], [1, 7], [6, 7], [7, 14], [13, 14], [14, 30], [29, 30], [30, 50], [49, 50], [50, 100], [99, 100], [100, 365], [364, 365], [365, 730], [800, 1095],
  ])("after %i days the next milestone is %i", (days, next) => {
    expect(nextMilestone(days)).toBe(next);
  });

  it("knows which lengths are milestones", () => {
    expect([7, 14, 30, 50, 100, 365, 730].every(isMilestone)).toBe(true);
    expect([0, -7, 1, 8, 15, 31, 51, 366, 400].some(isMilestone)).toBe(false);
  });
});

describe("addDays", () => {
  it("crosses month and year ends and leap days", () => {
    expect(addDays("2026-12-31", 1)).toBe("2027-01-01");
    expect(addDays("2026-03-01", -1)).toBe("2026-02-28");
    expect(addDays("2028-03-01", -1)).toBe("2028-02-29");
    expect(addDays("2026-12-30", 0)).toBe("2026-12-30");
  });
});

describe("weekStrip", () => {
  const today = "2026-12-30"; // a Wednesday

  it("covers the last 7 days, oldest first, with today last and ringed", () => {
    const strip = weekStrip(today, s(0, 0, false, null));
    expect(strip.map((d) => d.date)).toEqual(["2026-12-24", "2026-12-25", "2026-12-26", "2026-12-27", "2026-12-28", "2026-12-29", "2026-12-30"]);
    expect(strip.map((d) => d.letter).join("")).toBe("TFSSMTW");
    expect(strip[6]).toMatchObject({ today: true, weekday: "Wednesday", done: false });
    expect(strip.filter((d) => d.today)).toHaveLength(1);
    expect(strip.some((d) => d.done)).toBe(false);
  });

  it("fills the live streak's run ending at last_date", () => {
    const strip = weekStrip(today, s(3, 9, true, "2026-12-29"));
    expect(strip.map((d) => d.done)).toEqual([false, false, false, true, true, true, false]);
  });

  it("caps a long streak at the strip and adds posted days outside the run", () => {
    expect(weekStrip(today, s(40, 40, true, today)).every((d) => d.done)).toBe(true);
    const strip = weekStrip(today, s(1, 4, true, today), ["2026-12-25", "2026-12-25", "2026-11-01"]);
    expect(strip.filter((d) => d.done).map((d) => d.date)).toEqual(["2026-12-25", "2026-12-30"]);
  });

  it("ignores a broken streak's count (it only trusts posts then)", () => {
    expect(weekStrip(today, s(5, 9, false, "2026-12-20")).some((d) => d.done)).toBe(false);
  });
});

describe("milestoneProgress", () => {
  it("measures from the previous milestone to the next", () => {
    expect(milestoneProgress(0)).toBe(0);
    expect(milestoneProgress(-3)).toBe(0);
    expect(milestoneProgress(7)).toBe(0);
    expect(milestoneProgress(14)).toBe(0);
    expect(milestoneProgress(20)).toBeCloseTo(6 / 16);
    expect(milestoneProgress(3)).toBeCloseTo(3 / 7);
    expect(milestoneProgress(400)).toBeCloseTo(35 / 365);
  });
});

describe("milestone posts", () => {
  const post = (id: number, local_date: string, created_at = `${local_date}T12:00:00Z`) => ({ id, local_date, created_at });
  const live = s(14, 14, true, "2026-12-30");

  it("knows the streak length on each day of the current run, and nothing outside it", () => {
    expect(streakOnDay(live, "2026-12-30")).toBe(14);
    expect(streakOnDay(live, "2026-12-23")).toBe(7);
    expect(streakOnDay(live, "2026-12-17")).toBe(1);
    expect(streakOnDay(live, "2026-12-16")).toBeNull();
    expect(streakOnDay(live, "2026-12-31")).toBeNull();
    expect(streakOnDay(s(5, 9, false, "2026-12-20"), "2026-12-20")).toBeNull();
  });

  it("marks the earliest post on each milestone day of the run", () => {
    const posts = [
      post(9, "2026-12-30", "2026-12-30T18:00:00Z"), post(8, "2026-12-30", "2026-12-30T08:00:00Z"),
      post(7, "2026-12-29"), post(3, "2026-12-23"), post(2, "2026-12-16"), post(-1, "2026-12-30", "2026-12-30T01:00:00Z"),
    ];
    expect([...milestonePosts(posts, live)]).toEqual([[8, 14], [3, 7]]);
    expect([...milestonePosts(posts, s(8, 8, true, "2026-12-30"))]).toEqual([[7, 7]]);
    expect(milestonePosts(posts, s(5, 5, true, "2026-12-30")).size).toBe(0);
  });

  it("says when a post reached a milestone", () => {
    expect(reachedMilestone(s(13, 13, true, "2026-12-29"), s(14, 14, true, "2026-12-30"))).toBe(14);
    expect(reachedMilestone(s(14, 14, true, "2026-12-30"), s(14, 14, true, "2026-12-30"))).toBeNull(); // second post today
    expect(reachedMilestone(s(6, 6, false, "2026-12-20"), s(1, 6, true, "2026-12-30"))).toBeNull();
    expect(reachedMilestone(s(49, 49, true, "2026-12-29"), s(50, 50, true, "2026-12-30"))).toBe(50);
  });

  it("has a line for each milestone, and for later years", () => {
    expect(milestoneLine(7)).toMatch(/week/);
    expect(milestoneLine(730)).toBe("2 years, every single day.");
  });
});
