import type { ReactNode } from "react";
import { useState } from "react";
import { vi } from "vitest";
import { SessionProvider, type Session } from "@/components/AppShell";
import { me, type UserMe } from "@/lib/api";

/**
 * Renders children with a signed-in session whose user can be updated like the real one.
 * `refreshUser` re-reads GET /me like AppShell does (errors keep the old user).
 */
export function TestSession({ user, children, logOut = vi.fn() }: { user: UserMe; children: ReactNode; logOut?: () => void }) {
  const [current, setCurrent] = useState(user);
  const refreshUser = async () => {
    try {
      const fresh = await me();
      setCurrent(fresh);
    } catch {
      // keep what we have
    }
  };
  const session: Session = { user: current, setUser: (fn) => setCurrent(fn), refreshUser, logOut };
  return <SessionProvider value={session}>{children}</SessionProvider>;
}
