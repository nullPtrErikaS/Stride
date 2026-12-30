/** Used where the browser can't list its time zones (Intl.supportedValuesOf is missing). */
export const FALLBACK_ZONES = [
  "UTC",
  "Africa/Cairo", "Africa/Johannesburg", "Africa/Lagos", "Africa/Nairobi",
  "America/Anchorage", "America/Argentina/Buenos_Aires", "America/Bogota", "America/Chicago", "America/Denver",
  "America/Halifax", "America/Los_Angeles", "America/Mexico_City", "America/New_York", "America/Phoenix",
  "America/Santiago", "America/Sao_Paulo", "America/St_Johns", "America/Toronto", "America/Vancouver",
  "Asia/Bangkok", "Asia/Dhaka", "Asia/Dubai", "Asia/Hong_Kong", "Asia/Jakarta", "Asia/Jerusalem", "Asia/Karachi",
  "Asia/Kathmandu", "Asia/Kolkata", "Asia/Manila", "Asia/Seoul", "Asia/Shanghai", "Asia/Singapore", "Asia/Taipei",
  "Asia/Tehran", "Asia/Tokyo",
  "Atlantic/Reykjavik",
  "Australia/Adelaide", "Australia/Brisbane", "Australia/Perth", "Australia/Sydney",
  "Europe/Amsterdam", "Europe/Athens", "Europe/Berlin", "Europe/Dublin", "Europe/Istanbul", "Europe/Kyiv",
  "Europe/Lisbon", "Europe/London", "Europe/Madrid", "Europe/Moscow", "Europe/Paris", "Europe/Rome",
  "Europe/Stockholm", "Europe/Warsaw", "Europe/Zurich",
  "Pacific/Auckland", "Pacific/Honolulu",
] as const;

type IntlWithZones = typeof Intl & { supportedValuesOf?: (key: "timeZone") => string[] };

/** Every IANA zone the browser knows, sorted, always with UTC and `include` (the detected zone) in it. */
export function timeZoneList(include?: string, intl: IntlWithZones = Intl): string[] {
  let zones: string[];
  try {
    zones = intl.supportedValuesOf ? intl.supportedValuesOf("timeZone") : [...FALLBACK_ZONES];
  } catch {
    zones = [...FALLBACK_ZONES];
  }
  if (zones.length === 0) zones = [...FALLBACK_ZONES];
  const all = new Set(zones);
  all.add("UTC");
  if (include) all.add(include);
  return [...all].sort((a, b) => (a === "UTC" ? -1 : b === "UTC" ? 1 : a.localeCompare(b)));
}

/** The current UTC offset of a zone as Intl spells it, e.g. "GMT-6"; "" if it can't be read. */
export function zoneOffset(zone: string, now: Date = new Date()): string {
  try {
    const part = new Intl.DateTimeFormat("en-US", { timeZone: zone, timeZoneName: "shortOffset" })
      .formatToParts(now)
      .find((p) => p.type === "timeZoneName");
    return part?.value ?? "";
  } catch {
    return "";
  }
}

export type ZoneGroup = { region: string; zones: Array<{ value: string; label: string }> };

/**
 * Zones grouped by their region (America, Europe, …) for <optgroup>s. A label is the city with
 * spaces ("Los Angeles", "Buenos Aires (Argentina)") and the current offset.
 */
export function groupZones(zones: readonly string[], now: Date = new Date()): ZoneGroup[] {
  const groups = new Map<string, ZoneGroup>();
  for (const zone of zones) {
    const parts = zone.split("/");
    const region = parts.length > 1 ? parts[0]! : "General";
    const city = (parts.length > 1 ? parts[parts.length - 1]! : zone).replace(/_/g, " ");
    const middle = parts.length > 2 ? ` (${parts.slice(1, -1).join(", ").replace(/_/g, " ")})` : "";
    const offset = zoneOffset(zone, now);
    const label = `${city}${middle}${offset ? ` · ${offset}` : ""}`;
    if (!groups.has(region)) groups.set(region, { region, zones: [] });
    groups.get(region)!.zones.push({ value: zone, label });
  }
  return [...groups.values()];
}
