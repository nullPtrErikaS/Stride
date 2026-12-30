import Link from "next/link";
import type { ButtonHTMLAttributes, InputHTMLAttributes, ReactNode, Ref } from "react";
import { useId } from "react";
import { avatarTint } from "@/lib/avatar";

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

export function FormAlert({ message }: { message: string | null }) {
  // Always rendered so screen readers announce changes to the live region.
  return (
    <div role="alert" aria-live="assertive" className={message ? "rounded-xl bg-danger-soft px-4 py-3 text-sm text-danger" : "sr-only"}>
      {message}
    </div>
  );
}

export function AuthShell({ title, subtitle, children, footer }: { title: string; subtitle: string; children: ReactNode; footer: ReactNode }) {
  return (
    <main className="mx-auto flex min-h-dvh w-full max-w-md flex-col px-5 pb-10 pt-6 sm:pt-12">
      <Logo />
      <div className="mt-10 rounded-3xl border border-line bg-surface p-6 shadow-card sm:p-8">
        <h1 className="font-display text-2xl font-bold tracking-tight">{title}</h1>
        <p className="mt-1 text-sm text-muted">{subtitle}</p>
        <div className="mt-6">{children}</div>
      </div>
      <p className="mt-6 text-center text-sm text-muted">{footer}</p>
    </main>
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
