"use client";

import { useRouter } from "next/navigation";
import { useMemo, useState, type ChangeEvent, type FormEvent } from "react";
import { ApiError, login, register } from "@/lib/api";
import { setToken } from "@/lib/auth";
import { groupZones, timeZoneList } from "@/lib/timezones";
import { useHydrated, useRedirectIfSignedIn } from "@/lib/use-auth";
import { focusFirstInvalid } from "@/lib/form-focus";
import { Button, Field, FormAlert, SelectField } from "./ui";

type Values = { username: string; email: string; password: string; display_name: string; tz: string };
type Errors = Partial<Record<keyof Values, string>>;

const FIELD_ORDER: Array<keyof Values> = ["username", "email", "password", "display_name", "tz"];

const USERNAME = /^[a-z0-9_]{3,20}$/;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function browserTimeZone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
  } catch {
    return "UTC";
  }
}

export function validateSignup(v: Values): Errors {
  const errors: Errors = {};
  if (!USERNAME.test(v.username.trim().toLowerCase())) {
    errors.username = "Use 3 to 20 letters, numbers or underscores.";
  }
  if (!EMAIL.test(v.email.trim())) errors.email = "Enter a valid email address.";
  if (v.password.length < 8) errors.password = "Use at least 8 characters.";
  else if (v.password.length > 128) errors.password = "Use 128 characters or fewer.";
  if (v.display_name.trim().length > 50) errors.display_name = "Use 50 characters or fewer.";
  if (!v.tz.trim()) errors.tz = "Choose your time zone.";
  return errors;
}

export function SignupForm() {
  const router = useRouter();
  // The time zone is "" until hydrated: the page is prerendered on a server whose zone isn't the visitor's.
  // Until they pick one, the select shows (and sends) the browser's zone.
  const hydrated = useHydrated();
  const [values, setValues] = useState<Values>({ username: "", email: "", password: "", display_name: "", tz: "" });
  const detected = useMemo(() => (hydrated ? browserTimeZone() : ""), [hydrated]);
  const zoneGroups = useMemo(() => (hydrated ? groupZones(timeZoneList(detected)) : []), [hydrated, detected]);
  const tz = values.tz || detected;
  const [errors, setErrors] = useState<Errors>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const redirecting = useRedirectIfSignedIn(router);

  const update = (key: keyof Values) => (event: ChangeEvent<HTMLInputElement | HTMLSelectElement>) => {
    const value = event.target.value;
    setValues((prev) => ({ ...prev, [key]: value }));
    if (errors[key]) setErrors((prev) => ({ ...prev, [key]: undefined }));
  };

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    setFormError(null);
    const form = event.currentTarget;
    const clientErrors = validateSignup({ ...values, tz });
    setErrors(clientErrors);
    if (focusFirstInvalid(form, FIELD_ORDER, clientErrors)) return;

    setPending(true);
    try {
      const username = values.username.trim().toLowerCase();
      await register({
        username,
        email: values.email.trim(),
        password: values.password,
        display_name: values.display_name.trim() || null,
        tz: tz.trim(),
      });
      let token;
      try {
        token = await login(username, values.password);
      } catch {
        // The account exists now; send them to log in rather than retrying sign-up (which would 409).
        router.push("/login?created=1");
        return;
      }
      setToken(token.access_token, token.expires_in);
      router.push("/feed");
    } catch (error) {
      if (error instanceof ApiError) {
        const fieldMap: Errors = {};
        for (const [key, msg] of Object.entries(error.fields)) {
          if (key in values) fieldMap[key as keyof Values] = msg;
        }
        setErrors(fieldMap);
        setFormError(Object.keys(fieldMap).length > 0 ? "Please fix the highlighted fields." : error.detail);
        focusFirstInvalid(form, FIELD_ORDER, fieldMap);
      } else {
        setFormError("Something went wrong. Try again.");
      }
      setPending(false);
    }
  }

  if (redirecting && !pending) {
    return (
      <p role="status" className="text-sm text-muted">
        You&apos;re already logged in. Taking you to your feed…
      </p>
    );
  }

  return (
    <form noValidate onSubmit={onSubmit} className="flex flex-col gap-4" aria-busy={pending}>
      <FormAlert message={formError} />
      <Field label="Username" name="username" autoComplete="username" autoCapitalize="none" spellCheck={false} required
        value={values.username} onChange={update("username")} error={errors.username} hint="3–20 letters, numbers or underscores." />
      <Field label="Email" name="email" type="email" autoComplete="email" inputMode="email" required
        value={values.email} onChange={update("email")} error={errors.email} />
      <Field label="Password" name="password" type="password" autoComplete="new-password" required
        value={values.password} onChange={update("password")} error={errors.password} hint="At least 8 characters." />
      <Field label="Display name (optional)" name="display_name" autoComplete="nickname"
        value={values.display_name} onChange={update("display_name")} error={errors.display_name} hint="Shown to friends. Defaults to your username." />
      {/* The select carries the field's name (for focus on errors); the hidden input mirrors the value for plain form reads. */}
      <SelectField label="Time zone" name="tz" required value={tz} onChange={update("tz")} error={errors.tz}
        hint="Detected from this device. Your streak day ends at midnight here.">
        {zoneGroups.length === 0 ? <option value="">{tz || "Detecting…"}</option> : null}
        {zoneGroups.map((g) => (
          <optgroup key={g.region} label={g.region}>
            {g.zones.map((z) => (
              <option key={z.value} value={z.value}>
                {z.label}
              </option>
            ))}
          </optgroup>
        ))}
      </SelectField>
      <input type="hidden" name="tz" value={tz} />
      <Button type="submit" disabled={pending} className="mt-2 w-full">
        {pending ? "Creating your account…" : "Create account"}
      </Button>
    </form>
  );
}
