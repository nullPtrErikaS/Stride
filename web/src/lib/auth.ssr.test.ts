// @vitest-environment node
import { describe, expect, it, vi } from "vitest";

describe("token store without a window (server render)", () => {
  it("imports and works without touching window", async () => {
    expect(typeof window).toBe("undefined");
    const auth = await import("./auth");
    expect(auth.getToken()).toBeNull();
    expect(() => auth.setToken("abc", 60)).not.toThrow();
    expect(auth.getToken()).toBeNull();
    expect(() => auth.clearToken()).not.toThrow();
    const listener = vi.fn();
    const unsubscribe = auth.subscribe(listener);
    expect(() => unsubscribe()).not.toThrow();
    expect(auth.getSnapshot()).toBeNull();
    expect(auth.getServerSnapshot()).toBeNull();
  });
});
