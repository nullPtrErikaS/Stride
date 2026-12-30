"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { ApiError, me, type UserMe } from "@/lib/api";
import { clearToken } from "@/lib/auth";
import { loginHref } from "@/lib/safe-next";
import { useHydrated, useToken } from "@/lib/use-auth";
import { useActionMenu } from "./ActionMenu";
import { HomeIcon, LogOutIcon, UserIcon, UsersIcon } from "./icons";
import { Avatar, ErrorPanel, Loading, Logo, cx } from "./ui";

export type Session = {
  user: UserMe;
  /** Replace the signed-in user locally (e.g. a new streak after posting). */
  setUser: (update: (user: UserMe) => UserMe) => void;
  /** Re-read /me quietly (errors are ignored; the old value stays). */
  refreshUser: () => Promise<void>;
  logOut: () => void;
};

const SessionContext = createContext<Session | null>(null);

export function useSession(): Session {
  const session = useContext(SessionContext);
  if (!session) throw new Error("useSession must be used inside <AppShell>");
  return session;
}

/** For tests and previews: provide a session without loading one. */
export function SessionProvider({ value, children }: { value: Session; children: ReactNode }) {
  return <SessionContext.Provider value={value}>{children}</SessionContext.Provider>;
}

type State = { status: "loading" } | { status: "ready"; user: UserMe } | { status: "error"; message: string };

export function AppShell({ children }: { children: ReactNode }) {
  const router = useRouter();
  const pathname = usePathname();
  const hydrated = useHydrated();
  const token = useToken();
  const [state, setState] = useState<State>({ status: "loading" });
  const [attempt, setAttempt] = useState(0);
  // Set by Log out, so that redirect doesn't offer to come back to this page.
  const [loggingOut, setLoggingOut] = useState(false);
  // The page to come back to after logging in again; read when the token goes, not on every navigation.
  const here = useRef(pathname);
  useEffect(() => {
    here.current = pathname;
  }, [pathname]);

  useEffect(() => {
    if (!hydrated) return;
    if (!token) {
      // Signed out or the session expired: log in again and come back here.
      router.replace(loggingOut ? "/login" : loginHref(here.current));
      return;
    }
    const controller = new AbortController();
    me(controller.signal)
      .then((user) => setState({ status: "ready", user }))
      .catch((error: unknown) => {
        if (controller.signal.aborted) return;
        // A 401 clears the token, which re-runs this effect and redirects.
        if (error instanceof ApiError && error.status === 401) return;
        setState({ status: "error", message: error instanceof ApiError ? error.detail : "Couldn't load your account." });
      });
    return () => controller.abort();
  }, [hydrated, token, router, attempt, loggingOut]);

  const logOut = useCallback(() => {
    setLoggingOut(true);
    clearToken(); // the effect above then goes to /login
  }, []);

  const retry = useCallback(() => {
    setState({ status: "loading" });
    setAttempt((n) => n + 1);
  }, []);

  const setUser = useCallback((update: (user: UserMe) => UserMe) => {
    setState((prev) => (prev.status === "ready" ? { status: "ready", user: update(prev.user) } : prev));
  }, []);

  const refreshUser = useCallback(async () => {
    try {
      const user = await me();
      setState((prev) => (prev.status === "ready" ? { status: "ready", user } : prev));
    } catch {
      // keep what we have
    }
  }, []);

  const session = useMemo<Session | null>(
    () => (state.status === "ready" ? { user: state.user, setUser, refreshUser, logOut } : null),
    [state, setUser, refreshUser, logOut],
  );

  if (!session) {
    return (
      <div className="mx-auto min-h-dvh w-full max-w-2xl px-5 pt-6">
        <Logo />
        <div className="mt-10">
          {state.status === "error" ? (
            <ErrorPanel message={state.message} onRetry={retry} onLogOut={logOut} />
          ) : (
            <Loading label="Loading your Stride…" />
          )}
        </div>
      </div>
    );
  }

  return (
    <SessionContext.Provider value={session}>
      <div className="min-h-dvh pb-24 sm:pb-12">
        <TopBar user={session.user} onLogOut={logOut} />
        {/* Keyed on the user so a different account in this tab gets fresh pages and a fresh live socket. */}
        <main key={session.user.id} id="main" className="mx-auto w-full max-w-2xl px-4 pt-5 sm:px-6 sm:pt-8 lg:max-w-5xl">
          {children}
        </main>
        <BottomNav username={session.user.username} />
      </div>
    </SessionContext.Provider>
  );
}

function navItems(username: string) {
  return [
    { href: "/feed", label: "Feed", icon: HomeIcon, match: (p: string) => p === "/feed" },
    { href: "/friends", label: "Friends", icon: UsersIcon, match: (p: string) => p.startsWith("/friends") },
    { href: `/u/${username}`, label: "Profile", icon: UserIcon, match: (p: string) => p === `/u/${username}` },
  ];
}

/** Log out lives behind the avatar (with a link to your profile), not as a top-level nav item. */
function AccountMenu({ user, onLogOut }: { user: UserMe; onLogOut: () => void }) {
  const menu = useActionMenu({
    label: "Account",
    actions: [
      { label: "Your profile", href: `/u/${user.username}`, icon: <UserIcon size={18} /> },
      { label: "Log out", onSelect: onLogOut, icon: <LogOutIcon size={18} /> },
    ],
    triggerContent: <Avatar name={user.display_name} seed={user.username} size="sm" />,
    triggerClassName: "rounded-full hover:bg-transparent aria-expanded:bg-transparent",
  });
  return menu.trigger;
}

function TopBar({ user, onLogOut }: { user: UserMe; onLogOut: () => void }) {
  const pathname = usePathname() ?? "";
  const username = user.username;
  return (
    <header className="sticky top-0 z-20 border-b border-line bg-canvas/85 backdrop-blur-md">
      <div className="mx-auto flex h-16 w-full max-w-2xl items-center justify-between gap-4 px-4 sm:px-6 lg:max-w-5xl">
        <Logo href="/feed" />
        <nav aria-label="Main" className="hidden items-center gap-1 sm:flex">
          {navItems(username).map((item) => {
            const active = item.match(pathname);
            return (
              <Link
                key={item.href}
                href={item.href}
                aria-current={active ? "page" : undefined}
                className={cx(
                  "inline-flex min-h-11 items-center rounded-xl px-3.5 text-sm font-medium transition-colors",
                  active ? "bg-surface text-ink shadow-card ring-1 ring-line" : "text-muted hover:text-ink",
                )}
              >
                {item.label}
              </Link>
            );
          })}
        </nav>
        <AccountMenu user={user} onLogOut={onLogOut} />
      </div>
    </header>
  );
}

function BottomNav({ username }: { username: string }) {
  const pathname = usePathname() ?? "";
  return (
    <nav
      aria-label="Main"
      className="fixed inset-x-0 bottom-0 z-20 border-t border-line bg-surface/95 pb-[env(safe-area-inset-bottom)] backdrop-blur-md sm:hidden"
    >
      <ul className="mx-auto grid max-w-md grid-cols-3">
        {navItems(username).map((item) => {
          const active = item.match(pathname);
          const Icon = item.icon;
          return (
            <li key={item.href}>
              <Link
                href={item.href}
                aria-current={active ? "page" : undefined}
                className={cx(
                  "flex min-h-14 flex-col items-center justify-center gap-0.5 text-[11px] font-medium transition-colors",
                  active ? "text-accent" : "text-muted hover:text-ink",
                )}
              >
                <Icon size={22} />
                {item.label}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
