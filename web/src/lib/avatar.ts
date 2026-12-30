/**
 * Avatar tints: each username always gets the same soft color from a small palette.
 * The colors live in globals.css as --color-avatar-0..5 (light and dark values), so Tailwind sees the
 * full class names here.
 */
export const AVATAR_TINTS = ["bg-avatar-0", "bg-avatar-1", "bg-avatar-2", "bg-avatar-3", "bg-avatar-4", "bg-avatar-5"] as const;

/** FNV-1a over the code points of the lowercased seed: stable across sessions and browsers. */
export function hashSeed(seed: string): number {
  let hash = 0x811c9dc5;
  for (const ch of seed.toLowerCase()) {
    hash ^= ch.codePointAt(0)!;
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash;
}

export function avatarTint(seed: string): (typeof AVATAR_TINTS)[number] {
  return AVATAR_TINTS[hashSeed(seed) % AVATAR_TINTS.length]!;
}
