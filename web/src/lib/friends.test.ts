import { describe, expect, it } from "vitest";
import type { Friend } from "./api";
import { rankFriends } from "./friends";

const f = (name: string, current: number, longest: number, alive = current > 0): Friend => ({
  user: { id: name.length, username: name.toLowerCase(), display_name: name },
  since: "2026-12-01T00:00:00Z",
  friend_streak: { current, longest, alive, last_date: alive ? "2026-12-30" : null },
});

describe("rankFriends", () => {
  it("puts live shared streaks first, then best-ever, then name, without changing the input", () => {
    const input = [f("Zed", 0, 0), f("Ann", 0, 5), f("Bo", 3, 3), f("Cy", 7, 9), f("Al", 0, 0), f("Dee", 4, 4, false)];
    const ranked = rankFriends(input);
    expect(ranked.map((x) => x.user.display_name)).toEqual(["Cy", "Bo", "Ann", "Dee", "Al", "Zed"]);
    expect(input[0]!.user.display_name).toBe("Zed");
  });
});
