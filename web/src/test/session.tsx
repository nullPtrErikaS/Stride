import type { ReactNode } from "react";
import { useState } from "react";
import { vi } from "vitest";
import { SessionProvider, type Session } from "@/components/AppShell";
import type { UserMe } from "@/lib/api";

/** Renders children with a signed-in session whose user can be updated like the real one. */
export function TestSession({ user, children, logOut = vi.fn() }: { user: UserMe; children: ReactNode; logOut?: () => void }) {
  const [current, setCurrent] = useState(user);
  const session: Session = { user: current, setUser: (fn) => setCurrent(fn), refreshUser: async () => {}, logOut };
  return <SessionProvider value={session}>{children}</SessionProvider>;
}
