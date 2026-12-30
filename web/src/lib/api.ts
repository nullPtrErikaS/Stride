import type { components } from "./api-types";
import { clearToken, getToken } from "./auth";
import { API_BASE_URL } from "./config";

export type UserMe = components["schemas"]["UserMe"];
export type TokenOut = components["schemas"]["TokenOut"];
export type MeUpdate = components["schemas"]["MeUpdate"];
/** Sign-up body. `tz` has a server default, so it is optional here. */
export type RegisterIn = Omit<components["schemas"]["RegisterIn"], "tz"> & { tz?: string };
type ValidationError = components["schemas"]["ValidationError"];
export type Streak = components["schemas"]["StreakOut"];
export type UserPublic = components["schemas"]["UserPublic"];
export type Relationship = components["schemas"]["UserSearchItem"]["relationship"];
export type UserSearchItem = components["schemas"]["UserSearchItem"];
export type Profile = components["schemas"]["ProfileOut"];
export type Friend = components["schemas"]["FriendOut"];
export type FriendRequestOut = components["schemas"]["FriendRequestOut"];
export type PendingRequest = components["schemas"]["PendingRequestOut"];
export type FriendRequests = components["schemas"]["FriendRequestsOut"];
export type Post = components["schemas"]["PostOut"];
export type PostPage = components["schemas"]["PostPage"];
export type PageOptions = { cursor?: string | null; limit?: number; signal?: AbortSignal };

/** An error from the API (status = HTTP status) or from the network (status = 0). */
export class ApiError extends Error {
  readonly status: number;
  readonly detail: string;
  /** Per-field messages from a 422, keyed by the request field name (e.g. "password"). */
  readonly fields: Readonly<Record<string, string>>;

  constructor(status: number, detail: string, fields: Record<string, string> = {}) {
    super(detail);
    this.name = "ApiError";
    this.status = status;
    this.detail = detail;
    this.fields = fields;
  }
}

const NETWORK_ERROR = "Can't reach Stride right now. Check your connection and try again.";

function fieldKey(loc: unknown): string | null {
  if (!Array.isArray(loc)) return null;
  // FastAPI locations look like ["body", "password"]; drop the "body"/"query"/"path" prefix.
  const parts = loc.filter((part, i) => !(i === 0 && (part === "body" || part === "query" || part === "path")));
  const last = parts[parts.length - 1];
  return last === undefined ? null : String(last);
}

function label(key: string): string {
  const words = key.replace(/_/g, " ");
  return words.charAt(0).toUpperCase() + words.slice(1);
}

function validationErrors(detail: unknown): ValidationError[] {
  if (!Array.isArray(detail)) return [];
  return detail.filter(
    (item): item is ValidationError => typeof item === "object" && item !== null && typeof item.msg === "string",
  );
}

/** Per-field messages from a FastAPI 422 body. The first message per field wins. */
export function fieldErrors(body: unknown): Record<string, string> {
  const out: Record<string, string> = {};
  if (typeof body !== "object" || body === null || !("detail" in body)) return out;
  for (const item of validationErrors((body as { detail: unknown }).detail)) {
    const key = fieldKey(item.loc);
    if (key && !(key in out)) out[key] = cleanMsg(item.msg);
  }
  return out;
}

function cleanMsg(msg: string): string {
  // Pydantic prefixes some messages with "Value error, ".
  return msg.replace(/^Value error, /, "");
}

/** Turn FastAPI's `detail` (a string, or a 422 list of validation errors) into one readable message. */
export function detailMessage(body: unknown, fallback: string): string {
  if (typeof body !== "object" || body === null || !("detail" in body)) return fallback;
  const detail = (body as { detail: unknown }).detail;
  if (typeof detail === "string" && detail.trim()) return detail;
  const messages = validationErrors(detail).map((item) => {
    const key = fieldKey(item.loc);
    const msg = cleanMsg(item.msg);
    return key ? `${label(key)}: ${msg}` : msg;
  });
  if (messages.length > 0) return messages.join(" ");
  return fallback;
}

type RequestOptions = {
  method?: "GET" | "POST" | "PATCH" | "DELETE";
  json?: unknown;
  form?: Record<string, string>;
  /** Send the stored Bearer token; on 401, clear it. */
  auth?: boolean;
  signal?: AbortSignal;
};

async function request<T>(path: string, { method = "GET", json, form, auth = false, signal }: RequestOptions = {}): Promise<T> {
  const headers: Record<string, string> = { Accept: "application/json" };
  let body: BodyInit | undefined;
  if (json !== undefined) {
    headers["Content-Type"] = "application/json";
    body = JSON.stringify(json);
  } else if (form !== undefined) {
    headers["Content-Type"] = "application/x-www-form-urlencoded";
    body = new URLSearchParams(form).toString();
  }
  if (auth) {
    const token = getToken();
    if (!token) {
      // Expired or missing: tell subscribers so pages can redirect instead of waiting forever.
      clearToken();
      throw new ApiError(401, "Please log in again.");
    }
    headers.Authorization = `Bearer ${token}`;
  }

  let response: Response;
  try {
    response = await fetch(`${API_BASE_URL}${path}`, { method, headers, body, signal });
  } catch (error) {
    if (error instanceof DOMException && error.name === "AbortError") throw error;
    throw new ApiError(0, NETWORK_ERROR);
  }

  let data: unknown = null;
  const text = await response.text();
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      data = null;
    }
  }

  if (!response.ok) {
    if (auth && response.status === 401) clearToken();
    const fallback = response.status >= 500 ? "Something went wrong on our side. Try again in a moment." : `Request failed (${response.status}).`;
    throw new ApiError(response.status, detailMessage(data, fallback), response.status === 422 ? fieldErrors(data) : {});
  }
  return data as T;
}

export function register(body: RegisterIn, signal?: AbortSignal): Promise<UserMe> {
  return request<UserMe>("/auth/register", { method: "POST", json: body, signal });
}

/** OAuth2 password login. `username` may be the username or the email. */
export function login(username: string, password: string, signal?: AbortSignal): Promise<TokenOut> {
  return request<TokenOut>("/auth/login", { method: "POST", form: { username, password }, signal });
}

export function me(signal?: AbortSignal): Promise<UserMe> {
  return request<UserMe>("/me", { auth: true, signal });
}

export function updateMe(body: MeUpdate, signal?: AbortSignal): Promise<UserMe> {
  return request<UserMe>("/me", { method: "PATCH", json: body, auth: true, signal });
}

// ---------- friends, profiles, search ----------

/** Path segment for a username: normalised like the API does, then escaped. */
function userSeg(username: string): string {
  return encodeURIComponent(username.trim().toLowerCase());
}

function pageQuery({ cursor, limit }: PageOptions): string {
  const params = new URLSearchParams();
  if (cursor) params.set("cursor", cursor);
  if (limit !== undefined) params.set("limit", String(limit));
  const query = params.toString();
  return query ? `?${query}` : "";
}

export function searchUsers(q: string, signal?: AbortSignal): Promise<UserSearchItem[]> {
  return request<UserSearchItem[]>(`/users/search?${new URLSearchParams({ q: q.trim() })}`, { auth: true, signal });
}

export function getProfile(username: string, signal?: AbortSignal): Promise<Profile> {
  return request<Profile>(`/users/${userSeg(username)}`, { auth: true, signal });
}

export function listFriends(signal?: AbortSignal): Promise<Friend[]> {
  return request<Friend[]>("/friends", { auth: true, signal });
}

export function listRequests(signal?: AbortSignal): Promise<FriendRequests> {
  return request<FriendRequests>("/friends/requests", { auth: true, signal });
}

/** Send a friend request. If they had already asked you, this accepts theirs (status "accepted"). */
export function sendRequest(username: string): Promise<FriendRequestOut> {
  return request<FriendRequestOut>("/friends/requests", { method: "POST", json: { username: username.trim().toLowerCase() }, auth: true });
}

export function acceptRequest(username: string): Promise<Friend> {
  return request<Friend>(`/friends/requests/${userSeg(username)}/accept`, { method: "POST", auth: true });
}

export async function declineRequest(username: string): Promise<void> {
  await request<null>(`/friends/requests/${userSeg(username)}/decline`, { method: "POST", auth: true });
}

export async function cancelRequest(username: string): Promise<void> {
  await request<null>(`/friends/requests/${userSeg(username)}`, { method: "DELETE", auth: true });
}

export async function removeFriend(username: string): Promise<void> {
  await request<null>(`/friends/${userSeg(username)}`, { method: "DELETE", auth: true });
}

// ---------- posts, feed, cheers ----------

export function getFeed(options: PageOptions = {}): Promise<PostPage> {
  return request<PostPage>(`/feed${pageQuery(options)}`, { auth: true, signal: options.signal });
}

/** A user's posts. The API answers 404 when you aren't friends (or the user doesn't exist). */
export function getUserPosts(username: string, options: PageOptions = {}): Promise<PostPage> {
  return request<PostPage>(`/users/${userSeg(username)}/posts${pageQuery(options)}`, { auth: true, signal: options.signal });
}

export function createPost(text: string): Promise<Post> {
  return request<Post>("/posts", { method: "POST", json: { text }, auth: true });
}

export async function deletePost(postId: number): Promise<void> {
  await request<null>(`/posts/${postId}`, { method: "DELETE", auth: true });
}

export function cheerPost(postId: number): Promise<Post> {
  return request<Post>(`/posts/${postId}/cheer`, { method: "POST", auth: true });
}

export function uncheerPost(postId: number): Promise<Post> {
  return request<Post>(`/posts/${postId}/cheer`, { method: "DELETE", auth: true });
}
