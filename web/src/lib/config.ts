const DEFAULT_API_URL = "http://localhost:8000";

/** Base URL of the Stride API, without a trailing slash. Set NEXT_PUBLIC_API_URL to override. */
export function apiBaseUrl(value: string | undefined = process.env.NEXT_PUBLIC_API_URL): string {
  const base = value?.trim() || DEFAULT_API_URL;
  return base.replace(/\/+$/, "");
}

export const API_BASE_URL = apiBaseUrl();
