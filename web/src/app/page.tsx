import Link from "next/link";
import { ButtonLink, Logo } from "@/components/ui";

const week = [
  { day: "M", done: true },
  { day: "T", done: true },
  { day: "W", done: true },
  { day: "T", done: true },
  { day: "F", done: true },
  { day: "S", done: false },
  { day: "S", done: false },
];

export default function Landing() {
  return (
    <main data-testid="landing" className="mx-auto flex min-h-dvh w-full max-w-5xl flex-col px-5 pb-12 pt-6">
      <header className="flex items-center justify-between">
        <Logo />
        <nav aria-label="Account" className="flex items-center gap-1">
          <Link href="/login" className="rounded-lg px-3 py-2 text-sm font-medium text-muted hover:text-ink">
            Log in
          </Link>
        </nav>
      </header>

      <section className="mt-14 grid items-center gap-12 md:mt-24 md:grid-cols-[1.15fr_1fr]">
        <div>
          <p className="inline-flex items-center gap-2 rounded-full bg-accent-soft px-3 py-1 text-xs font-semibold uppercase tracking-wider text-accent-strong">
            Daily wins, shared
          </p>
          <h1 className="mt-5 font-display text-4xl font-extrabold leading-[1.05] tracking-tight text-balance sm:text-5xl md:text-6xl">
            Turn your to-do list into a social experience
          </h1>
          <p className="mt-5 max-w-lg text-lg leading-relaxed text-muted text-pretty">
            Post one thing you got done each day. Your friends see it, cheer it, and you keep a streak going together.
            Small wins add up when someone&apos;s watching.
          </p>
          <div className="mt-8 flex flex-col gap-3 sm:flex-row">
            <ButtonLink href="/signup">Sign up, it&apos;s free</ButtonLink>
            <ButtonLink href="/login" variant="ghost">
              Log in
            </ButtonLink>
          </div>
        </div>

        <figure aria-label="Example of a Stride post" className="relative mx-auto w-full max-w-sm">
          <div aria-hidden="true" className="absolute -inset-3 -z-10 rotate-2 rounded-[2rem] bg-accent-soft" />
          <div className="rounded-3xl border border-line bg-surface p-5 shadow-sm">
            <div className="flex items-center gap-3">
              <span aria-hidden="true" className="grid size-10 place-items-center rounded-full bg-ink font-display font-bold text-canvas">
                M
              </span>
              <div className="min-w-0">
                <p className="font-semibold leading-tight">Maya</p>
                <p className="text-xs text-muted">Today · 7:42 PM</p>
              </div>
              <span className="ml-auto rounded-full bg-accent-soft px-2.5 py-1 text-xs font-bold text-accent-strong">
                12-day streak
              </span>
            </div>
            <p className="mt-4 text-[15px] leading-relaxed">Finished the stats problem set and ran 3 miles before dinner.</p>
            <div className="mt-5 flex items-center justify-between border-t border-line pt-4">
              <ol className="flex gap-1.5" aria-label="This week: 5 of 7 days posted">
                {week.map(({ day, done }, i) => (
                  <li
                    key={i}
                    className={`grid size-7 place-items-center rounded-lg text-[11px] font-bold ${
                      done ? "bg-accent text-white" : "bg-canvas text-muted"
                    }`}
                  >
                    {day}
                  </li>
                ))}
              </ol>
              <span className="text-xs font-medium text-muted">4 cheers</span>
            </div>
          </div>
        </figure>
      </section>

      <section aria-label="How it works" className="mt-20 grid gap-4 sm:grid-cols-3">
        {[
          ["Post it", "One line about what you finished. No feeds full of noise."],
          ["Keep the streak", "Post every day in your own time zone to keep it alive."],
          ["Bring friends", "Shared streaks with friends make skipping a day harder."],
        ].map(([title, body], i) => (
          <div key={title} className="rounded-2xl border border-line bg-surface/60 p-5">
            <p className="font-display text-sm font-bold text-accent">0{i + 1}</p>
            <h2 className="mt-2 font-semibold">{title}</h2>
            <p className="mt-1 text-sm leading-relaxed text-muted">{body}</p>
          </div>
        ))}
      </section>
    </main>
  );
}
