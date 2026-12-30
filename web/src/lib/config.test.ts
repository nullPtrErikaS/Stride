import { describe, expect, it } from "vitest";
import { apiBaseUrl } from "./config";

describe("apiBaseUrl", () => {
  it("defaults to localhost:8000", () => {
    expect(apiBaseUrl(undefined)).toBe("http://localhost:8000");
    expect(apiBaseUrl("  ")).toBe("http://localhost:8000");
  });

  it("uses the given URL without trailing slashes", () => {
    expect(apiBaseUrl("https://api.example.test/")).toBe("https://api.example.test");
    expect(apiBaseUrl("https://api.example.test/v1//")).toBe("https://api.example.test/v1");
  });
});
