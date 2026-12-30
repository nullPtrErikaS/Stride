import Link from "next/link";
import type { ButtonHTMLAttributes, InputHTMLAttributes, ReactNode, Ref, SelectHTMLAttributes } from "react";
import { useId } from "react";
import { avatarTint } from "@/lib/avatar";
import { FlameIcon } from "./icons";

export function cx(...parts: Array<string | false | null | undefined>): string {
  return parts.filter(Boolean).join(" ");
}

export function Logo({ className, href = "/" }: { className?: string; href?: string }) {
  return (
    <Link
      href={href}
      className={cx("inline-flex min-h-11 items-center gap-2 rounded-lg font-display text-lg font-bold tracking-tight", className)}
    >
      <span aria-hidden="true" className="grid size-7 place-items-center rounded-lg bg-ink text-canvas">
        {/* Three rising steps: a stride. */}
        <svg width="16" height="16" viewBox="0 0 16 16" fill="currentColor" focusable="false">
          <rect x="1.5" y="9" width="3.5" height="5.5" rx="1" />
          <rect x="6.25" y="5.5" width="3.5" height="9" rx="1" opacity="0.8" />
          <rect x="11" y="1.5" width="3.5" height="13" rx="1" fill="var(--color-accent)" />
        </svg>
      </span>
      Stride
    </Link>
  );
}

type Variant = "primary" | "secondary" | "ghost" | "danger";
type Size = "md" | "sm";

const base =
  "inline-flex min-h-11 select-none items-center justify-center gap-2 rounded-xl font-semibold transition-[background-color,border-color,color,transform] duration-150 active:scale-[0.98] disabled:cursor-not-allowed disabled:active:scale-100";

/*
 * Disabled states are drawn per variant, not by fading: a faded accent reads as broken (washed-out
 * peach in light mode, mud in dark). A disabled primary is a calm neutral chip instead.
 * Hover only applies while enabled (not-disabled also matches links, which are never :disabled).
 */
const variants: Record<Variant, string> = {
  primary: "bg-accent-fill text-on-accent hover:not-disabled:bg-accent-fill-hover disabled:bg-line disabled:text-muted",
  secondary: "border border-line bg-surface text-ink hover:not-disabled:border-line-strong hover:not-disabled:bg-sunken disabled:text-muted",
  ghost: "text-muted hover:not-disabled:bg-sunken hover:not-disabled:text-ink disabled:opacity-60",
  danger: "border border-danger/30 bg-danger-soft text-danger hover:not-disabled:border-danger/60 disabled:opacity-60",
};

const sizes: Record<Size, string> = { md: "px-5 text-sm", sm: "min-w-11 px-3 text-sm" };

export function buttonClass(variant: Variant = "primary", size: Size = "md", className?: string): string {
  return cx(base, variants[variant], sizes[size], className);
}

type ButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & { variant?: Variant; size?: Size; ref?: Ref<HTMLButtonElement> };

export function Button({ variant = "primary", size = "md", className, type = "button", ...props }: ButtonProps) {
  return <button type={type} className={buttonClass(variant, size, className)} {...props} />;
}

export function ButtonLink({
  href, children, variant = "primary", size = "md", className,
}: { href: string; children: ReactNode; variant?: Variant; size?: Size; className?: string }) {
  return (
    <Link href={href} className={buttonClass(variant, size, className)}>
      {children}
    </Link>
  );
}

type FieldProps = Omit<InputHTMLAttributes<HTMLInputElement>, "id"> & {
  label: string;
  error?: string;
  hint?: string;
  ref?: Ref<HTMLInputElement>;
};

export function Field({ label, error, hint, className, ...input }: FieldProps) {
  const id = useId();
  // Only point at what is on screen: the error replaces the hint while shown.
  const hintId = hint && !error ? `${id}-hint` : undefined;
  const errorId = error ? `${id}-error` : undefined;
  return (
    <div className={cx("flex flex-col gap-1.5", className)}>
      <label htmlFor={id} className="text-sm font-medium text-ink">
        {label}
      </label>
      <input
        id={id}
        aria-invalid={error ? true : undefined}
        aria-describedby={errorId ?? hintId}
        className={cx(
          "min-h-11 rounded-xl border bg-surface px-3.5 text-base text-ink placeholder:text-muted",
          "transition-colors focus-visible:outline-2 focus-visible:outline-offset-0 focus-visible:outline-accent",
          error ? "border-danger" : "border-field-line hover:border-muted",
        )}
        {...input}
      />
      {hintId ? (
        <p id={hintId} className="text-xs text-muted">
          {hint}
        </p>
      ) : null}
      {errorId ? (
        <p id={errorId} className="text-sm text-danger">
          {error}
        </p>
      ) : null}
    </div>
  );
}

type SelectFieldProps = Omit<SelectHTMLAttributes<HTMLSelectElement>, "id"> & {
  label: string;
  error?: string;
  hint?: string;
  ref?: Ref<HTMLSelectElement>;
  children: ReactNode;
};

/** A labelled native <select> styled like Field, with the same hint/error wiring. */
export function SelectField({ label, error, hint, className, children, ...select }: SelectFieldProps) {
  const id = useId();
  const hintId = hint && !error ? `${id}-hint` : undefined;
  const errorId = error ? `${id}-error` : undefined;
  return (
    <div className={cx("flex flex-col gap-1.5", className)}>
      <label htmlFor={id} className="text-sm font-medium text-ink">
        {label}
      </label>
      <div className="relative">
        <select
          id={id}
          aria-invalid={error ? true : undefined}
          aria-describedby={errorId ?? hintId}
          className={cx(
            "min-h-11 w-full appearance-none rounded-xl border bg-surface py-2 pl-3.5 pr-10 text-base text-ink",
            "transition-colors focus-visible:outline-2 focus-visible:outline-offset-0 focus-visible:outline-accent",
            error ? "border-danger" : "border-field-line hover:border-muted",
          )}
          {...select}
        >
          {children}
        </select>
        <svg aria-hidden="true" focusable="false" width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.8"
          strokeLinecap="round" strokeLinejoin="round" className="pointer-events-none absolute right-3.5 top-1/2 -translate-y-1/2 text-muted">
          <path d="m4 6 4 4 4-4" />
        </svg>
      </div>
      {hintId ? (
        <p id={hintId} className="text-xs text-muted">
          {hint}
        </p>
      ) : null}
      {errorId ? (
        <p id={errorId} className="text-sm text-danger">
          {error}
        </p>
      ) : null}
    </div>
  );
}

export function FormAlert({ message }: { message: string | null }) {
  // Always rendered so screen readers announce changes to the live region.
  return (
    <div role="alert" aria-live="assertive" className={message ? "rounded-xl bg-danger-soft px-4 py-3 text-sm text-danger" : "sr-only"}>
      {message}
    </div>
  );
}

/**
 * Log in / sign up. From lg: a warm brand panel on the left (what Stride is, in one look) and the form
 * on the right. On phones: the logo, a one-line pitch, then the form card.
 */
export function AuthShell({ title, subtitle, children, footer }: { title: string; subtitle: string; children: ReactNode; footer: ReactNode }) {
  return (
    <main className="min-h-dvh lg:grid lg:grid-cols-[minmax(0,1fr)_minmax(0,1.05fr)]">
      <BrandPanel />
      <div className="mx-auto flex w-full max-w-md flex-col px-5 pb-10 pt-6 sm:pt-10 lg:max-w-[26rem] lg:justify-center lg:py-16">
        <div className="lg:hidden">
          <Logo />
          <p className="mt-3 flex items-center gap-2 text-sm text-muted">
            <span aria-hidden="true" className="h-px w-6 bg-line-strong" />
            One win a day, with friends.
          </p>
        </div>
        <div className="mt-8 rounded-3xl bg-surface p-6 shadow-card ring-1 ring-line/80 sm:p-8 lg:mt-0">
          <h1 className="font-display text-[26px] font-bold leading-tight tracking-tight">{title}</h1>
          <p className="mt-1.5 text-sm text-muted">{subtitle}</p>
          <div className="mt-7">{children}</div>
        </div>
        <p className="mt-6 text-center text-sm text-muted">{footer}</p>
      </div>
    </main>
  );
}

/** The left half of the auth pages from lg up: the pitch, and a still of a day in the app. */
function BrandPanel() {
  const rows = [
    { name: "Jonas", seed: "demo_jonas", text: "Wrote 800 words before work", cheers: 3 },
    { name: "Lena", seed: "demo_lena", text: "Played the nocturne through without stopping", cheers: 5 },
  ];
  return (
    <aside
      aria-hidden="true"
      className="relative hidden overflow-hidden bg-accent-soft px-12 py-10 lg:flex lg:flex-col xl:px-16"
    >
      {/* A soft warm glow behind the pitch; flat color everywhere else. */}
      <div className="pointer-events-none absolute -left-24 -top-24 size-[28rem] rounded-full bg-flame/10 blur-3xl" />
      <div className="relative">
        <Logo />
      </div>
      <div className="relative my-auto max-w-md py-12">
        <h2 className="font-display text-[44px] font-extrabold leading-[1.05] tracking-tight text-balance text-ink">
          One win a day. Friends who notice.
        </h2>
        <p className="mt-4 max-w-sm text-base leading-relaxed text-muted text-pretty">
          Post what you got done, cheer your friends, and keep a streak going together.
        </p>
        <div className="mt-10 flex flex-col gap-2.5">
          <div className="flex items-center gap-3 rounded-2xl bg-surface px-4 py-3 shadow-float ring-1 ring-line/80">
            <span className="grid size-11 place-items-center rounded-xl bg-accent-soft">
              <FlameIcon size={26} />
            </span>
            <p className="leading-tight">
              <span className="font-display text-2xl font-extrabold tabular-nums tracking-tight">14</span>
              <span className="ml-1.5 text-sm font-semibold">day streak</span>
              <span className="block text-xs text-muted">Today&apos;s in. Your streak is safe.</span>
            </p>
          </div>
          {rows.map((r, i) => (
            <div key={r.seed} className={cx("flex items-center gap-3 rounded-2xl bg-surface px-4 py-3 shadow-card ring-1 ring-line/80", i === 1 && "ml-6 opacity-90")}>
              <Avatar name={r.name} seed={r.seed} size="sm" />
              <p className="min-w-0 flex-1 leading-snug">
                <span className="block text-xs font-semibold text-muted">{r.name}</span>
                <span className="block truncate text-[15px] font-medium text-ink">{r.text}</span>
              </p>
              <span className="text-xs font-semibold tabular-nums text-accent">+{r.cheers}</span>
            </div>
          ))}
        </div>
      </div>
      <p className="relative text-xs text-muted">Streak days end at midnight in your own time zone.</p>
    </aside>
  );
}

/** A quiet heading above a group: sentence case, small and semibold (no all-caps eyebrows). */
export function SectionLabel({ children, id, className, tabIndex }: { children: ReactNode; id?: string; className?: string; tabIndex?: number }) {
  return (
    <h2 id={id} tabIndex={tabIndex} className={cx("px-1 font-display text-[15px] font-semibold tracking-tight text-ink", className)}>
      {children}
    </h2>
  );
}

/** White initials on a gradient that `seed` (the username) picks, so each person keeps one look. */
export function Avatar({ name, seed, size = "md", className }: { name: string; seed?: string; size?: "xs" | "sm" | "md" | "lg"; className?: string }) {
  const initials = name
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((w) => w[0]?.toUpperCase() ?? "")
    .join("");
  return (
    <span
      aria-hidden="true"
      className={cx(
        "grid shrink-0 select-none place-items-center rounded-full font-display font-semibold tracking-wide text-white",
        avatarTint(seed ?? name),
        size === "xs" && "size-7 text-[10px]",
        size === "sm" && "size-9 text-xs",
        size === "md" && "size-10 text-sm",
        size === "lg" && "size-16 text-xl",
        className,
      )}
    >
      {initials || "?"}
    </span>
  );
}

export function Spinner({ className }: { className?: string }) {
  return (
    <span
      aria-hidden="true"
      className={cx("inline-block size-4 animate-spin rounded-full border-2 border-current border-r-transparent", className)}
    />
  );
}

/** A loading placeholder that screen readers hear as a status. */
export function Loading({ label, children }: { label: string; children?: ReactNode }) {
  return (
    <div role="status" aria-live="polite">
      <span className="sr-only">{label}</span>
      {children ?? (
        <div aria-hidden="true" className="space-y-3">
          <div className="h-5 w-40 animate-pulse rounded-md bg-line" />
          <div className="h-20 animate-pulse rounded-2xl bg-line/60" />
          <div className="h-20 animate-pulse rounded-2xl bg-line/40" />
        </div>
      )}
    </div>
  );
}

/** An error with a Retry button (and optionally Log out). */
export function ErrorPanel({ message, onRetry, onLogOut, className }: { message: string; onRetry?: () => void; onLogOut?: () => void; className?: string }) {
  return (
    <div role="alert" className={cx("rounded-2xl border border-danger/20 bg-danger-soft px-5 py-4", className)}>
      <p className="text-sm font-medium text-danger">{message}</p>
      {onRetry || onLogOut ? (
        <div className="mt-3 flex flex-wrap gap-2">
          {onRetry ? (
            <Button variant="secondary" size="sm" onClick={onRetry}>
              Retry
            </Button>
          ) : null}
          {onLogOut ? (
            <Button variant="ghost" size="sm" onClick={onLogOut}>
              Log out
            </Button>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
