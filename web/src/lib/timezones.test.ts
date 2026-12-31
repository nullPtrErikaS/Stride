import { describe, expect, it } from "vitest";
import { FALLBACK_ZONES, groupZones, timeZoneList, zoneOffset } from "./timezones";

describe("timeZoneList", () => {
  it("lists the browser's zones sorted, UTC first, with the detected zone included", () => {
    const intl = { ...Intl, supportedValuesOf: () => ["Europe/Paris", "America/Chicago"] } as typeof Intl;
    expect(timeZoneList("Asia/Kathmandu", intl)).toEqual(["UTC", "America/Chicago", "Asia/Kathmandu", "Europe/Paris"]);
  });

  it("falls back to a short list when supportedValuesOf is missing, throws or is empty", () => {
    const missing = { ...Intl, supportedValuesOf: undefined } as unknown as typeof Intl;
    const throws = { ...Intl, supportedValuesOf: () => { throw new Error("nope"); } } as unknown as typeof Intl;
    const empty = { ...Intl, supportedValuesOf: () => [] } as unknown as typeof Intl;
    for (const intl of [missing, throws, empty]) {
      const list = timeZoneList(undefined, intl);
      expect(list[0]).toBe("UTC");
      expect(list).toContain("America/Chicago");
      expect(list).toHaveLength(FALLBACK_ZONES.length);
    }
  });
});

describe("groupZones", () => {
  it("groups by region with readable city labels and offsets", () => {
    const winter = new Date("2026-12-30T12:00:00Z");
    const groups = groupZones(["UTC", "America/Chicago", "America/Argentina/Buenos_Aires", "Asia/Kolkata"], winter);
    expect(groups.map((g) => g.region)).toEqual(["General", "America", "Asia"]);
    expect(groups[1]!.zones).toEqual([
      { value: "America/Chicago", label: "Chicago · GMT-6" },
      { value: "America/Argentina/Buenos_Aires", label: "Buenos Aires (Argentina) · GMT-3" },
    ]);
    expect(groups[2]!.zones[0]!.label).toBe("Kolkata · GMT+5:30");
  });

  it("leaves the offset out for a zone Intl can't read", () => {
    expect(zoneOffset("Not/AZone")).toBe("");
    expect(groupZones(["Not/AZone"])[0]!.zones[0]!.label).toBe("AZone");
  });
});
