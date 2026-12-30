import { describe, expect, it } from "vitest";
import { clockTime, dayIn, dayLabel, groupByDay, postStamp, postTime } from "./time";

const HOUR = 3_600_000;

describe("dayIn", () => {
  it("reads the calendar day in the given zone", () => {
    expect(dayIn("2026-12-31T03:30:00Z", "UTC")).toBe("2026-12-31");
    expect(dayIn("2026-12-31T03:30:00Z", "America/Chicago")).toBe("2026-12-30");
    expect(dayIn("2026-12-30T20:00:00Z", "Asia/Tokyo")).toBe("2026-12-31");
  });
  it("falls back to UTC for an unknown zone and is empty for a bad date", () => {
    expect(dayIn("2026-12-31T03:30:00Z", "Mars/Base")).toBe("2026-12-31");
    expect(dayIn("nope", "UTC")).toBe("");
  });
});

describe("dayLabel", () => {
  const today = "2026-12-30";
  it.each([
    ["2026-12-30", "Today"],
    ["2026-12-29", "Yesterday"],
    ["2026-12-28", "Monday"],
    ["2026-12-24", "Thursday"],
    ["2026-12-23", "Dec 23"],
    ["2025-12-23", "Dec 23, 2025"],
  ])("%s → %s", (day, label) => {
    expect(dayLabel(day, today)).toBe(label);
  });
  it("labels across a year end by days, not by year", () => {
    expect(dayLabel("2026-12-31", "2027-01-01")).toBe("Yesterday");
    expect(dayLabel("2026-12-28", "2027-01-01")).toBe("Monday");
  });
});

describe("groupByDay", () => {
  const now = Date.parse("2026-12-30T18:00:00Z");
  const at = (iso: string) => ({ created_at: iso });

  it("groups a newest-first list into Today / Yesterday / older runs in the viewer's zone", () => {
    const items = [at("2026-12-30T17:00:00Z"), at("2026-12-30T01:00:00Z"), at("2026-12-29T12:00:00Z"), at("2026-12-20T12:00:00Z")];
    expect(groupByDay(items, "UTC", now).map((g) => [g.label, g.items.length])).toEqual([["Today", 2], ["Yesterday", 1], ["Dec 20", 1]]);
    // 01:00 UTC on the 30th is still the 29th in Chicago.
    expect(groupByDay(items, "America/Chicago", now).map((g) => [g.label, g.items.length])).toEqual([["Today", 1], ["Yesterday", 2], ["Dec 20", 1]]);
  });

  it("keeps order: an out-of-order item starts a new run rather than moving", () => {
    const items = [at("2026-12-30T17:00:00Z"), at("2026-12-29T12:00:00Z"), at("2026-12-30T10:00:00Z")];
    expect(groupByDay(items, "UTC", now).map((g) => g.label)).toEqual(["Today", "Yesterday", "Today"]);
  });

  it("is empty for no items", () => {
    expect(groupByDay([], "UTC", now)).toEqual([]);
  });
});

describe("postTime and clockTime", () => {
  const now = Date.parse("2026-12-30T18:00:00Z");
  it("is relative inside a day and a clock time after that", () => {
    expect(postTime(new Date(now - 3 * HOUR).toISOString(), "UTC", now)).toBe("3h");
    expect(postTime("2026-12-28T19:42:00Z", "UTC", now)).toBe("7:42 PM");
    expect(postTime("2026-12-28T19:42:00Z", "America/Chicago", now)).toBe("1:42 PM");
    expect(postTime("bad", "UTC", now)).toBe("");
  });
  it("falls back to UTC for an unknown zone", () => {
    expect(clockTime("2026-12-28T19:42:00Z", "Mars/Base")).toBe("7:42 PM");
    expect(clockTime("bad", "UTC")).toBe("");
  });
});

describe("postStamp", () => {
  const now = Date.parse("2026-12-30T18:00:00Z");
  it("adds the day to the clock time once a post is a day old", () => {
    expect(postStamp(new Date(now - 2 * HOUR).toISOString(), "UTC", now)).toBe("2h");
    expect(postStamp("2026-12-29T09:15:00Z", "UTC", now)).toBe("Yesterday · 9:15 AM");
    expect(postStamp("2026-12-20T21:30:00Z", "UTC", now)).toBe("Dec 20 · 9:30 PM");
    expect(postStamp("bad", "UTC", now)).toBe("");
  });
});
