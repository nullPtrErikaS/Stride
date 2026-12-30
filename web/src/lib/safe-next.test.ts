import { describe, expect, it } from "vitest";
import { loginHref, safeNextPath } from "./safe-next";

describe("safeNextPath", () => {
  it("keeps same-origin paths with their query and hash", () => {
    expect(safeNextPath("/friends")).toBe("/friends");
    expect(safeNextPath("/u/sam?tab=posts#top")).toBe("/u/sam?tab=posts#top");
    expect(safeNextPath(["/feed", "/other"])).toBe("/feed");
  });

  it.each([
    ["missing", undefined],
    ["empty", ""],
    ["relative", "friends"],
    ["absolute URL", "https://evil.example/x"],
    ["protocol-relative", "//evil.example"],
    ["backslash trick", "/\\evil.example"],
    ["tab trick", "/\t/evil.example"],
    ["newline trick", "/\n/evil.example"],
    ["javascript:", "javascript:alert(1)"],
    ["encoded slashes stay a path", "/%2F%2Fevil.example"],
    ["the login page itself", "/login?next=/feed"],
  ])("rejects %s", (_, value) => {
    const out = safeNextPath(value);
    if (value === "/%2F%2Fevil.example") expect(out).toBe("/%2F%2Fevil.example");
    else expect(out).toBeNull();
  });
});

describe("loginHref", () => {
  it("adds the page to come back to, but not for the landing page or junk", () => {
    expect(loginHref("/friends")).toBe("/login?next=%2Ffriends");
    expect(loginHref("/")).toBe("/login");
    expect(loginHref(null)).toBe("/login");
    expect(loginHref("//evil.example")).toBe("/login");
  });
});
