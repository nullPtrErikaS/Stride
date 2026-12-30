import { describe, expect, it } from "vitest";
import { relativeTime } from "./time";

const now = Date.parse("2026-12-30T18:00:00Z");
const ago = (ms: number) => new Date(now - ms).toISOString();
const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;

describe("relativeTime", () => {
  it.each([
    [ago(10_000), "now"],
    [ago(-30_000), "now"], // a little clock skew reads as now
    [ago(MIN), "1m"],
    [ago(59 * MIN), "59m"],
    [ago(3 * HOUR), "3h"],
    [ago(23 * HOUR + 59 * MIN), "23h"],
    [ago(DAY), "1d"],
    [ago(6 * DAY), "6d"],
  ])("%s → %s", (iso, label) => {
    expect(relativeTime(iso, now)).toBe(label);
  });

  it("shows a short date after a week, with the year when it differs", () => {
    expect(relativeTime("2026-12-03T12:00:00Z", now)).toBe("Dec 3");
    expect(relativeTime("2025-11-20T12:00:00Z", now)).toBe("Nov 20, 2025");
  });

  it("returns an empty string for a bad date", () => {
    expect(relativeTime("not a date", now)).toBe("");
  });
});
