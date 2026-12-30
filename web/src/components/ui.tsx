import Link from "next/link";
import type { ButtonHTMLAttributes, InputHTMLAttributes, ReactNode } from "react";
import { useId } from "react";

function cx(...parts: Array<string | false | null | undefined>): string {
  return parts.filter(Boolean).join(" ");
}

export function Logo({ className }: { className?: string }) {
  return (
    <Link href="/" className={cx("inline-flex items-center gap-2 rounded-lg font-display text-lg font-bold tracking-tight", className)}>
      <span aria-hidden="true" className="grid size-7 place-items-center rounded-lg bg-ink text-sm text-canvas">
        S
      </span>
      Stride
    </Link>
  );
}

type ButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & { variant?: "primary" | "ghost" };

export function Button({ variant = "primary", className, type = "button", ...props }: ButtonProps) {
  return (
    <button
      type={type}
      className={cx(
        "inline-flex min-h-11 items-center justify-center rounded-xl px-5 text-sm font-semibold transition-colors",
        "disabled:cursor-not-allowed disabled:opacity-60",
        variant === "primary" && "bg-accent text-white hover:bg-accent-strong",
        variant === "ghost" && "border border-line bg-surface text-ink hover:bg-canvas",
        className,
      )}
      {...props}
    />
  );
}

export function ButtonLink({ href, children, variant = "primary" }: { href: string; children: ReactNode; variant?: "primary" | "ghost" }) {
  return (
    <Link
      href={href}
      className={cx(
        "inline-flex min-h-11 items-center justify-center rounded-xl px-5 text-sm font-semibold transition-colors",
        variant === "primary" && "bg-accent text-white hover:bg-accent-strong",
        variant === "ghost" && "border border-line bg-surface text-ink hover:bg-canvas",
      )}
    >
      {children}
    </Link>
  );
}

type FieldProps = Omit<InputHTMLAttributes<HTMLInputElement>, "id"> & {
  label: string;
  error?: string;
  hint?: string;
};

export function Field({ label, error, hint, className, ...input }: FieldProps) {
  const id = useId();
  const hintId = hint ? `${id}-hint` : undefined;
  const errorId = error ? `${id}-error` : undefined;
  return (
    <div className={cx("flex flex-col gap-1.5", className)}>
      <label htmlFor={id} className="text-sm font-medium text-ink">
        {label}
      </label>
      <input
        id={id}
        aria-invalid={error ? true : undefined}
        aria-describedby={[hintId, errorId].filter(Boolean).join(" ") || undefined}
        className={cx(
          "min-h-11 rounded-xl border bg-surface px-3.5 text-base text-ink placeholder:text-muted/70",
          "transition-colors focus-visible:outline-2 focus-visible:outline-offset-0 focus-visible:outline-accent",
          error ? "border-danger" : "border-line hover:border-muted/50",
        )}
        {...input}
      />
      {hint && !error ? (
        <p id={hintId} className="text-xs text-muted">
          {hint}
        </p>
      ) : null}
      {error ? (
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
      <div className="mt-10 rounded-3xl border border-line bg-surface p-6 shadow-[0_1px_0_rgba(0,0,0,0.03)] sm:p-8">
        <h1 className="font-display text-2xl font-bold tracking-tight">{title}</h1>
        <p className="mt-1 text-sm text-muted">{subtitle}</p>
        <div className="mt-6">{children}</div>
      </div>
      <p className="mt-6 text-center text-sm text-muted">{footer}</p>
    </main>
  );
}
