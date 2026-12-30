import { describe, expect, it } from "vitest";
import { AVATAR_TINTS, avatarTint, hashSeed } from "./avatar";

describe("avatarTint", () => {
  it("is deterministic and ignores case", () => {
    expect(avatarTint("maya")).toBe(avatarTint("maya"));
    expect(avatarTint("Maya")).toBe(avatarTint("maya"));
    expect(hashSeed("")).toBe(0x811c9dc5);
  });

  it("spreads usernames over the whole palette", () => {
    const seen = new Set(Array.from({ length: 60 }, (_, i) => avatarTint(`user${i}`)));
    expect(seen.size).toBe(AVATAR_TINTS.length);
  });

  it("handles non-Latin names", () => {
    expect(AVATAR_TINTS).toContain(avatarTint("😀ñ"));
  });
});
