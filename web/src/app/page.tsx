import Link from "next/link";
import { CheerIcon, FlameIcon } from "@/components/icons";
import { Avatar, ButtonLink, Logo } from "@/components/ui";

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
            {/* "to-do" never splits across lines; text-balance evens out the rest. */}
            Turn your <span className="whitespace-nowrap">to-do</span> list into a social experience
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

        <figure aria-label="Example of a Stride post" className="relative mx-auto w-full max-w-sm pt-8">
          {/* Two friends' cards peek out behind: a feed, not a lone card. One soft shadow, no offset glow. */}
          <div aria-hidden="true" className="absolute inset-x-8 top-0 h-24 rounded-3xl bg-surface/70 ring-1 ring-line" />
          <div aria-hidden="true" className="absolute inset-x-4 top-4 flex h-24 items-start gap-2.5 rounded-3xl bg-surface/90 px-5 pt-3 shadow-card ring-1 ring-line">
            <span className="size-5 rounded-full bg-avatar-1 opacity-70" />
            <span className="mt-1.5 h-2 w-24 rounded-full bg-line" />
            <span className="ml-auto mt-1.5 h-2 w-8 rounded-full bg-accent-soft" />
          </div>
          <div className="relative rounded-3xl bg-surface p-5 shadow-float ring-1 ring-line">
            <div className="flex items-center gap-3">
              <Avatar name="Maya" seed="maya-landing" />
              <div className="min-w-0">
                <p className="font-semibold leading-tight">Maya</p>
                <p className="text-xs text-muted">Today · 7:42 PM</p>
              </div>
              <span className="ml-auto inline-flex items-center gap-1 rounded-full bg-accent-soft px-2.5 py-1 text-xs font-bold text-accent-strong">
                <FlameIcon size={14} />
                12-day streak
              </span>
            </div>
            <p className="mt-4 text-[17px] font-medium leading-snug">Finished the stats problem set and ran 3 miles before dinner.</p>
            <div className="mt-5 flex items-center justify-between border-t border-line pt-4">
              <ol className="flex gap-1.5" aria-label="This week: 5 of 7 days posted">
                {week.map(({ day, done }, i) => (
                  <li
                    key={i}
                    className={`grid size-7 place-items-center rounded-full text-[11px] font-bold ${
                      done ? "bg-accent-fill text-on-accent" : "bg-sunken text-muted ring-1 ring-line"
                    }`}
                  >
                    {day}
                  </li>
                ))}
              </ol>
              <span className="inline-flex items-center gap-1 text-sm font-semibold text-accent">
                <span className="grid size-8 place-items-center rounded-full bg-accent-soft">
                  <CheerIcon size={20} active />
                </span>
                4<span className="sr-only"> cheers</span>
              </span>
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
          <div key={title} className="rounded-3xl bg-surface/70 p-5 ring-1 ring-line">
            <p className="font-display text-sm font-bold text-accent">0{i + 1}</p>
            <h2 className="mt-2 font-semibold">{title}</h2>
            <p className="mt-1 text-sm leading-relaxed text-muted">{body}</p>
          </div>
        ))}
      </section>
    </main>
  );
}
