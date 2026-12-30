import { vi } from "vitest";

export const router = {
  push: vi.fn(),
  replace: vi.fn(),
  back: vi.fn(),
  forward: vi.fn(),
  refresh: vi.fn(),
  prefetch: vi.fn(),
};

/** The path usePathname() returns in tests; set `location.pathname` to change it. */
export const location = { pathname: "/feed" };

/** Use as: vi.mock("next/navigation", async () => (await import("@/test/next-navigation")).navigationModule()) */
export function navigationModule() {
  return { useRouter: () => router, usePathname: () => location.pathname };
}
