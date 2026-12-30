/**
 * The "come back here after logging in" path (`/login?next=/friends`). Only same-origin paths are
 * allowed, so a crafted link can't bounce someone to another site after they log in (open redirect).
 */

const BASE = "https://stride.invalid";

/** `value` as a path on this site ("/friends?x=1"), or null if it is missing or could leave the site. */
export function safeNextPath(value: unknown): string | null {
  const raw = Array.isArray(value) ? value[0] : value;
  if (typeof raw !== "string" || !raw.startsWith("/") || raw.startsWith("//")) return null;
  // Browsers treat "\" like "/" and drop tabs and newlines, so "/\evil" and "/\t/evil" mean "//evil".
  if (/[\\\u0000-\u001f\u007f]/.test(raw)) return null;
  let url: URL;
  try {
    url = new URL(raw, BASE);
  } catch {
    return null;
  }
  if (url.origin !== BASE) return null;
  // Coming back to the login page would just loop.
  if (url.pathname === "/login" || url.pathname === "/signup") return null;
  return `${url.pathname}${url.search}${url.hash}`;
}

/** The login page, remembering `path` to come back to when it is worth it. */
export function loginHref(path: string | null | undefined): string {
  const next = safeNextPath(path);
  if (!next || next === "/") return "/login";
  return `/login?${new URLSearchParams({ next })}`;
}
