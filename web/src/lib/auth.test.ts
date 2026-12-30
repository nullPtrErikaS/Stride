// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { TOKEN_KEY, clearToken, getServerSnapshot, getSnapshot, getToken, setToken, subscribe } from "./auth";

describe("token store", () => {
  afterEach(() => vi.useRealTimers());

  it("stores a token with an expiry from expires_in", () => {
    setToken("abc", 60, 1_000);
    expect(JSON.parse(window.localStorage.getItem(TOKEN_KEY)!)).toEqual({ token: "abc", expiresAt: 61_000 });
    expect(getToken(60_999)).toBe("abc");
  });

  it("returns null and removes the entry once expired", () => {
    setToken("abc", 60, 1_000);
    expect(getToken(61_000)).toBeNull();
    expect(window.localStorage.getItem(TOKEN_KEY)).toBeNull();
  });

  it("uses the current time by default", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-30T12:00:00Z"));
    setToken("abc", 3600);
    expect(getToken()).toBe("abc");
    vi.setSystemTime(new Date("2026-12-30T13:00:01Z"));
    expect(getToken()).toBeNull();
  });

  it("treats corrupt or wrongly shaped entries as signed out", () => {
    window.localStorage.setItem(TOKEN_KEY, "{not json");
    expect(getToken()).toBeNull();
    expect(window.localStorage.getItem(TOKEN_KEY)).toBeNull();
    window.localStorage.setItem(TOKEN_KEY, JSON.stringify({ token: 1, expiresAt: "x" }));
    expect(getToken()).toBeNull();
  });

  it("clears the token", () => {
    setToken("abc", 60);
    clearToken();
    expect(getToken()).toBeNull();
  });

  it("notifies subscribers on set and clear, and stops after unsubscribe", () => {
    const listener = vi.fn();
    const unsubscribe = subscribe(listener);
    setToken("abc", 60);
    clearToken();
    expect(listener).toHaveBeenCalledTimes(2);
    unsubscribe();
    setToken("abc", 60);
    expect(listener).toHaveBeenCalledTimes(2);
  });

  it("notifies on storage events from other tabs for this key only", () => {
    const listener = vi.fn();
    const unsubscribe = subscribe(listener);
    window.dispatchEvent(new StorageEvent("storage", { key: "other" }));
    expect(listener).not.toHaveBeenCalled();
    window.dispatchEvent(new StorageEvent("storage", { key: TOKEN_KEY }));
    window.dispatchEvent(new StorageEvent("storage", { key: null }));
    expect(listener).toHaveBeenCalledTimes(2);
    unsubscribe();
  });

  it("gives React snapshots: client reads storage, server is always signed out", () => {
    setToken("abc", 60);
    expect(getSnapshot()).toBe("abc");
    expect(getServerSnapshot()).toBeNull();
  });

  it("treats blocked storage as signed out", () => {
    const spy = vi.spyOn(window, "localStorage", "get").mockImplementation(() => {
      throw new DOMException("denied", "SecurityError");
    });
    expect(getToken()).toBeNull();
    expect(() => setToken("abc", 60)).not.toThrow();
    expect(() => clearToken()).not.toThrow();
    spy.mockRestore();
  });
});
