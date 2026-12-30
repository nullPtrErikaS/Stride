import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  acceptRequest, cancelRequest, cheerPost, createPost, declineRequest, deletePost, getFeed, getProfile,
  getUserPosts, listFriends, listRequests, removeFriend, searchUsers, sendRequest, uncheerPost,
} from "./api";
import { setToken } from "./auth";

const BASE = "http://localhost:8000";
const json = (status: number, body: unknown) =>
  new Response(body === undefined ? null : JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

let fetchMock: ReturnType<typeof vi.fn>;
beforeEach(() => {
  fetchMock = vi.fn().mockImplementation(async () => json(200, { ok: true }));
  vi.stubGlobal("fetch", fetchMock);
  setToken("tok", 3600);
});
afterEach(() => vi.unstubAllGlobals());

function call(i = -1): { url: string; method: string; body: unknown; auth: string | undefined } {
  const c = fetchMock.mock.calls.at(i) as [string, RequestInit];
  const headers = c[1].headers as Record<string, string>;
  return { url: c[0], method: c[1].method ?? "GET", body: c[1].body ? JSON.parse(c[1].body as string) : undefined, auth: headers.Authorization };
}

describe("social API", () => {
  it.each([
    ["getFeed()", () => getFeed(), "GET", "/feed"],
    ["getFeed(cursor, limit)", () => getFeed({ cursor: "a b=", limit: 10 }), "GET", "/feed?cursor=a+b%3D&limit=10"],
    ["getUserPosts", () => getUserPosts("Maya_1", { cursor: "c" }), "GET", "/users/maya_1/posts?cursor=c"],
    ["getProfile", () => getProfile("a/b"), "GET", "/users/a%2Fb"],
    ["searchUsers", () => searchUsers(" ma "), "GET", "/users/search?q=ma"],
    ["listFriends", () => listFriends(), "GET", "/friends"],
    ["listRequests", () => listRequests(), "GET", "/friends/requests"],
    ["acceptRequest", () => acceptRequest("sam"), "POST", "/friends/requests/sam/accept"],
    ["declineRequest", () => declineRequest("sam"), "POST", "/friends/requests/sam/decline"],
    ["cancelRequest", () => cancelRequest("sam"), "DELETE", "/friends/requests/sam"],
    ["removeFriend", () => removeFriend("sam"), "DELETE", "/friends/sam"],
    ["deletePost", () => deletePost(7), "DELETE", "/posts/7"],
    ["cheerPost", () => cheerPost(7), "POST", "/posts/7/cheer"],
    ["uncheerPost", () => uncheerPost(7), "DELETE", "/posts/7/cheer"],
  ])("%s calls the right route with auth", async (_name, fn, method, path) => {
    await fn();
    const c = call();
    expect(c.url).toBe(`${BASE}${path}`);
    expect(c.method).toBe(method);
    expect(c.auth).toBe("Bearer tok");
  });

  it("createPost and sendRequest send JSON bodies", async () => {
    await createPost("Shipped the thing");
    expect(call()).toMatchObject({ url: `${BASE}/posts`, method: "POST", body: { text: "Shipped the thing" } });
    await sendRequest("Sam");
    expect(call()).toMatchObject({ url: `${BASE}/friends/requests`, method: "POST", body: { username: "sam" } });
  });

  it("returns undefined for 204 routes", async () => {
    fetchMock.mockResolvedValueOnce(new Response(null, { status: 204 }));
    await expect(deletePost(1)).resolves.toBeUndefined();
  });
});
