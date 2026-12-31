import type { Friend } from "./api";

/**
 * Friends ordered for "streaks together": live shared streaks first (longest current first),
 * then by best-ever shared streak, then by name. Does not change the input.
 */
export function rankFriends(friends: readonly Friend[]): Friend[] {
  const live = (f: Friend) => (f.friend_streak.alive ? f.friend_streak.current : 0);
  return [...friends].sort(
    (a, b) =>
      live(b) - live(a) ||
      b.friend_streak.longest - a.friend_streak.longest ||
      a.user.display_name.localeCompare(b.user.display_name),
  );
}
