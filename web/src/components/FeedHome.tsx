"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { ApiError, me, type UserMe } from "@/lib/api";
import { clearToken } from "@/lib/auth";
import { useHydrated, useToken } from "@/lib/use-auth";
import { Button, Logo } from "./ui";

type State = { status: "loading" } | { status: "ready"; user: UserMe } | { status: "error"; message: string };

export function FeedHome() {
  const router = useRouter();
  const hydrated = useHydrated();
  const token = useToken();
  const [state, setState] = useState<State>({ status: "loading" });

  useEffect(() => {
    if (!hydrated) return;
    if (!token) {
      router.replace("/login");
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
  }, [hydrated, token, router]);

  function logOut() {
    clearToken();
    router.replace("/login");
  }

  return (
    <main className="mx-auto flex min-h-dvh w-full max-w-2xl flex-col px-5 pb-12 pt-6">
      <header className="flex items-center justify-between">
        <Logo />
        {state.status === "ready" ? (
          <Button variant="ghost" onClick={logOut}>
            Log out
          </Button>
        ) : null}
      </header>

      <section className="mt-10" aria-live="polite">
        {state.status === "loading" ? (
          <div className="space-y-3" aria-label="Loading">
            <div className="h-8 w-48 animate-pulse rounded-lg bg-line" />
            <div className="h-24 animate-pulse rounded-3xl bg-line/60" />
          </div>
        ) : null}

        {state.status === "error" ? (
          <div role="alert" className="rounded-2xl bg-danger-soft px-4 py-3 text-sm text-danger">
            {state.message}
          </div>
        ) : null}

        {state.status === "ready" ? (
          <>
            <h1 className="font-display text-3xl font-extrabold tracking-tight">Hi, {state.user.display_name}</h1>
            <div className="mt-6 rounded-3xl border border-line bg-surface p-6">
              <p className="text-sm font-semibold text-accent-strong">
                {state.user.streak.current > 0
                  ? `${state.user.streak.current}-day streak`
                  : "No streak yet"}
              </p>
              <p className="mt-2 text-muted">Your feed is coming soon. This is where you&apos;ll post today&apos;s win and see your friends&apos;.</p>
            </div>
          </>
        ) : null}
      </section>
    </main>
  );
}
