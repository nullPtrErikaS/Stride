import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError, detailMessage, fieldErrors, login, me, register, updateMe } from "./api";
import { getToken, setToken } from "./auth";

const BASE = "http://localhost:8000";

const user = {
  id: 1,
  username: "maya",
  display_name: "Maya",
  email: "maya@example.com",
  tz: "America/Chicago",
  created_at: "2026-12-30T12:00:00Z",
  streak: { current: 0, longest: 0, alive: false, last_date: null },
};

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
}

let fetchMock: ReturnType<typeof vi.fn>;

beforeEach(() => {
  fetchMock = vi.fn();
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

function lastCall(): [string, RequestInit] {
  const call = fetchMock.mock.calls.at(-1);
  if (!call) throw new Error("fetch was not called");
  return call as [string, RequestInit];
}

describe("register", () => {
  it("posts JSON and returns the user", async () => {
    fetchMock.mockResolvedValue(jsonResponse(201, user));
    const result = await register({ username: "maya", email: "maya@example.com", password: "longenough", tz: "UTC" });
    expect(result).toEqual(user);
    const [url, init] = lastCall();
    expect(url).toBe(`${BASE}/auth/register`);
    expect(init.method).toBe("POST");
    expect((init.headers as Record<string, string>)["Content-Type"]).toBe("application/json");
    expect(JSON.parse(init.body as string)).toEqual({ username: "maya", email: "maya@example.com", password: "longenough", tz: "UTC" });
    expect((init.headers as Record<string, string>).Authorization).toBeUndefined();
  });

  it("throws ApiError with the string detail on 409", async () => {
    fetchMock.mockResolvedValue(jsonResponse(409, { detail: "Username or email already in use" }));
    const error = await register({ username: "maya", email: "m@e.co", password: "longenough" }).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ApiError);
    expect(error).toMatchObject({ status: 409, detail: "Username or email already in use", message: "Username or email already in use" });
  });

  it("turns a FastAPI 422 detail array into a message and per-field errors", async () => {
    fetchMock.mockResolvedValue(
      jsonResponse(422, {
        detail: [
          { type: "string_too_short", loc: ["body", "password"], msg: "String should have at least 8 characters", input: "x" },
          { type: "value_error", loc: ["body", "tz"], msg: "Value error, unknown time zone", input: "Mars/Base" },
          { type: "missing", loc: ["body", "display_name"], msg: "Field required" },
        ],
      }),
    );
    const error = (await register({ username: "maya", email: "m@e.co", password: "x" }).catch((e: unknown) => e)) as ApiError;
    expect(error.status).toBe(422);
    expect(error.detail).toBe(
      "Password: String should have at least 8 characters Tz: unknown time zone Display name: Field required",
    );
    expect(error.fields).toEqual({
      password: "String should have at least 8 characters",
      tz: "unknown time zone",
      display_name: "Field required",
    });
  });
});

describe("login", () => {
  it("sends the OAuth2 password form, form-encoded", async () => {
    fetchMock.mockResolvedValue(jsonResponse(200, { access_token: "tok", token_type: "bearer", expires_in: 3600 }));
    const token = await login("maya@example.com", "p&ss word");
    expect(token.access_token).toBe("tok");
    const [url, init] = lastCall();
    expect(url).toBe(`${BASE}/auth/login`);
    expect((init.headers as Record<string, string>)["Content-Type"]).toBe("application/x-www-form-urlencoded");
    const form = new URLSearchParams(init.body as string);
    expect(form.get("username")).toBe("maya@example.com");
    expect(form.get("password")).toBe("p&ss word");
  });

  it("does not clear a stored token on a wrong-password 401", async () => {
    setToken("existing", 3600);
    fetchMock.mockResolvedValue(jsonResponse(401, { detail: "Wrong username or password" }));
    await expect(login("maya", "nope")).rejects.toMatchObject({ status: 401, detail: "Wrong username or password" });
    expect(getToken()).toBe("existing");
  });
});

describe("authed calls", () => {
  it("me attaches the Bearer token", async () => {
    setToken("tok123", 3600);
    fetchMock.mockResolvedValue(jsonResponse(200, user));
    await expect(me()).resolves.toEqual(user);
    const [url, init] = lastCall();
    expect(url).toBe(`${BASE}/me`);
    expect((init.headers as Record<string, string>).Authorization).toBe("Bearer tok123");
  });

  it("clears the token on 401", async () => {
    setToken("stale", 3600);
    fetchMock.mockResolvedValue(jsonResponse(401, { detail: "Not authenticated" }));
    await expect(me()).rejects.toMatchObject({ status: 401, detail: "Not authenticated" });
    expect(getToken()).toBeNull();
  });

  it("fails fast with 401 and no request when there is no token", async () => {
    await expect(me()).rejects.toMatchObject({ status: 401 });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("updateMe sends a PATCH with JSON", async () => {
    setToken("tok", 3600);
    fetchMock.mockResolvedValue(jsonResponse(200, { ...user, display_name: "M" }));
    const result = await updateMe({ display_name: "M" });
    expect(result.display_name).toBe("M");
    const [, init] = lastCall();
    expect(init.method).toBe("PATCH");
    expect(JSON.parse(init.body as string)).toEqual({ display_name: "M" });
  });
});

describe("errors", () => {
  it("wraps a network failure as ApiError status 0", async () => {
    fetchMock.mockRejectedValue(new TypeError("Failed to fetch"));
    const error = (await login("maya", "pw").catch((e: unknown) => e)) as ApiError;
    expect(error).toBeInstanceOf(ApiError);
    expect(error.status).toBe(0);
    expect(error.detail).toMatch(/can't reach stride/i);
  });

  it("rethrows aborts unchanged", async () => {
    const abort = new DOMException("aborted", "AbortError");
    fetchMock.mockRejectedValue(abort);
    await expect(login("maya", "pw")).rejects.toBe(abort);
  });

  it("uses a fallback message for non-JSON error bodies", async () => {
    fetchMock.mockResolvedValue(new Response("<html>Bad gateway</html>", { status: 502 }));
    await expect(login("maya", "pw")).rejects.toMatchObject({ status: 502, detail: expect.stringMatching(/went wrong/i) });
    fetchMock.mockResolvedValue(new Response("", { status: 404 }));
    await expect(login("maya", "pw")).rejects.toMatchObject({ status: 404, detail: "Request failed (404)." });
  });

  it("detailMessage and fieldErrors handle odd shapes", () => {
    expect(detailMessage(null, "fb")).toBe("fb");
    expect(detailMessage({ detail: "" }, "fb")).toBe("fb");
    expect(detailMessage({ detail: [{ nope: 1 }] }, "fb")).toBe("fb");
    expect(detailMessage({ detail: [{ msg: "Bad input", loc: [] }] }, "fb")).toBe("Bad input");
    expect(detailMessage({ detail: { msg: "x" } }, "fb")).toBe("fb");
    expect(fieldErrors("nope")).toEqual({});
    expect(fieldErrors({ detail: [{ msg: "a", loc: ["body", "x"] }, { msg: "b", loc: ["body", "x"] }, { msg: "c" }] })).toEqual({ x: "a" });
  });

  it("returns null data for an empty success body", async () => {
    setToken("tok", 3600);
    fetchMock.mockResolvedValue(new Response(null, { status: 204 }));
    await expect(me()).resolves.toBeNull();
  });
});
