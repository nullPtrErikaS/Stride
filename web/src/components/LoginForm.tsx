"use client";

import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { ApiError, login } from "@/lib/api";
import { setToken } from "@/lib/auth";
import { useRedirectIfSignedIn } from "@/lib/use-auth";
import { focusFirstInvalid } from "@/lib/form-focus";
import { safeNextPath } from "@/lib/safe-next";
import { Button, Field, FormAlert } from "./ui";

type Errors = { username?: string; password?: string };

/** `next`: where to go after logging in (from ?next=); only same-site paths are followed, else /feed. */
export function LoginForm({ notice, next }: { notice?: string; next?: string }) {
  const router = useRouter();
  const destination = safeNextPath(next) ?? "/feed";
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [errors, setErrors] = useState<Errors>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const redirecting = useRedirectIfSignedIn(router, destination);

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    setFormError(null);
    const clientErrors: Errors = {};
    if (!username.trim()) clientErrors.username = "Enter your username or email.";
    if (!password) clientErrors.password = "Enter your password.";
    setErrors(clientErrors);
    if (focusFirstInvalid(event.currentTarget, ["username", "password"], clientErrors)) return;

    setPending(true);
    try {
      const token = await login(username.trim(), password);
      setToken(token.access_token, token.expires_in);
      router.push(destination);
    } catch (error) {
      setFormError(error instanceof ApiError ? error.detail : "Something went wrong. Try again.");
      setPending(false);
    }
  }

  if (redirecting && !pending) {
    return (
      <p role="status" className="text-sm text-muted">
        You&apos;re already logged in. {destination === "/feed" ? "Taking you to your feed…" : "Taking you back…"}
      </p>
    );
  }

  return (
    <form noValidate onSubmit={onSubmit} className="flex flex-col gap-4" aria-busy={pending}>
      {notice && !formError ? (
        <p role="status" className="rounded-xl bg-accent-soft px-4 py-3 text-sm text-accent-strong">
          {notice}
        </p>
      ) : null}
      <FormAlert message={formError} />
      <Field label="Username or email" name="username" autoComplete="username" autoCapitalize="none" spellCheck={false} required
        value={username} error={errors.username}
        onChange={(e) => { setUsername(e.target.value); if (errors.username) setErrors((p) => ({ ...p, username: undefined })); }} />
      <Field label="Password" name="password" type="password" autoComplete="current-password" required
        value={password} error={errors.password}
        onChange={(e) => { setPassword(e.target.value); if (errors.password) setErrors((p) => ({ ...p, password: undefined })); }} />
      <Button type="submit" disabled={pending} className="mt-2 w-full">
        {pending ? "Logging in…" : "Log in"}
      </Button>
    </form>
  );
}
