"""Fill a local database with a believable Stride demo.

Usage (from backend/):
    python3 scripts/seed_demo.py            # uses STRIDE_DATABASE_URL, default sqlite:///./stride-demo.db
    python3 scripts/seed_demo.py --reset    # remove the demo users (and only their data) first, then seed

What you get: 6 demo users with clearly fake names and @example.com emails, all sharing one demo
password (printed once), friendships plus two pending requests, about three weeks of posts in each
user's own time zone, cheers between friends, and a spread of streaks:

    demo_maya   14-day streak, posted today
    demo_theo   broken streak (a 9-day run that ended 4 days ago)
    demo_priya  new user, joined today, first post today
    demo_jonas  5-day streak, hasn't posted yet today (still alive)
    demo_lena   on-and-off poster, posted today
    demo_omar   3-day streak

Dates are relative to today, so the streaks stay current whenever you run it. The random choices
(texts, times, cheers) come from a fixed seed, so two runs on the same day produce the same demo.

Refuses to run against a non-SQLite URL unless --force, and refuses if the demo users already exist
unless --reset. Never use the demo password anywhere real.
"""

from __future__ import annotations

import argparse
import os
import random
import sys
from collections.abc import Mapping, Sequence
from dataclasses import dataclass
from datetime import UTC, date, datetime, time, timedelta
from pathlib import Path
from zoneinfo import ZoneInfo

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from sqlmodel import Session, col, delete, or_, select  # noqa: E402

from stride_api.db import create_tables, make_engine  # noqa: E402
from stride_api.models import Cheer, Friendship, Post, User  # noqa: E402
from stride_api.security import hash_password  # noqa: E402
from stride_api.streaks import local_date_for, personal_streak  # noqa: E402

DEFAULT_URL = "sqlite:///./stride-demo.db"
DEMO_PASSWORD = "demo-password-123"
SEED = 20261230
WINDOW_DAYS = 21


@dataclass(frozen=True)
class Person:
    username: str
    display_name: str
    tz: str
    texts: tuple[str, ...]


PEOPLE: tuple[Person, ...] = (
    Person("demo_maya", "Maya Example", "America/Chicago", (
        "Ran 5k before work", "30 minutes of yoga, finally touched my toes", "Hit 10,000 steps without trying",
        "Intervals: 6 x 400m, last one was the fastest", "Stretched for 15 minutes after lifting",
        "Long run, 12k at an easy pace", "Core workout done, planks are still awful",
        "Biked to the office instead of driving", "Upper body day: new PR on rows",
        "Recovery walk with the dog", "Swam 20 laps at the Y", "Hill repeats in the cold. Worth it",
        "Did the stairs at work instead of the elevator all day", "Foam rolled and went to bed early",
        "Leg day. Walking down stairs is a problem now", "Tried a spin class, survived",
        "Easy 3 miles with a friend from work", "Mobility routine before breakfast",
        "Squats and deadlifts, kept the form clean", "Walked to the farmers market and back",
        "Tempo run, held my goal pace for 4k", "Pilates video in the living room",
        "Lunch break walk around the lake", "Pushups every hour on the hour",
        "Rode 25k on the trail", "Shoveled the whole driveway, counting it",
        "Rest day done right: long stretch and a nap", "Ran in the snow for the first time this year",
    )),
    Person("demo_theo", "Theo Sample", "Europe/Berlin", (
        "Finished a Spanish lesson", "Reviewed 50 flashcards", "Watched a short film in Spanish, no subtitles",
        "Wrote a paragraph about my weekend in Spanish", "Practiced verb conjugations for 20 minutes",
        "Had a 15-minute call with my language partner", "Learned 12 new words", "Read a news article in Spanish",
        "Listened to a Spanish podcast on the train", "Ordered coffee in Spanish at the café downtown",
        "Finally get the subjunctive. Mostly", "Changed my phone to Spanish for the week",
        "Sang along to a song and looked up every word", "Did a full unit test in the course app, 88%",
        "Labeled everything in the kitchen with sticky notes", "Texted my language partner only in Spanish",
        "Read two pages of a kids' book out loud", "Shadowed a news clip for 10 minutes",
        "Wrote a short email to my tutor in Spanish", "Cleared the review pile, zero cards due",
        "Watched a cooking show in Spanish and made the dish", "Practiced rolling my r's in the car",
        "Translated a recipe for my mom",
    )),
    Person("demo_priya", "Priya Placeholder", "Asia/Kolkata", (
        "Set up my first Stride goal: code every day", "Solved two practice problems", "Pushed my first commit this week",
    )),
    Person("demo_jonas", "Jonas Demo", "America/Los_Angeles", (
        "Read 20 pages", "Wrote 500 words of my draft", "Finished a chapter of the Le Guin book",
        "Outlined the next section", "Journaled for 10 minutes", "Edited yesterday's pages",
        "Read a short story before bed", "Wrote 800 words, best day this month",
        "Cut a scene I loved because it didn't work", "Library run: three new books",
        "Wrote the opening paragraph five times, kept the fourth", "Read on the bus instead of scrolling",
        "Sent chapter two to my writing group", "Rewrote the ending of the first act",
        "Finished the audiobook on my commute", "Wrote 300 words before work",
        "Morning pages, three of them", "Read the first act of a play",
        "Worked out the timeline on index cards", "Wrote a letter to my grandpa",
        "Read 40 pages, couldn't stop", "Fixed the dialogue in the café scene",
        "Wrote in the park for an hour", "Started a new notebook just for ideas",
    )),
    Person("demo_lena", "Lena Testwell", "Asia/Tokyo", (
        "Practiced piano for 30 minutes", "Learned the first page of a new piece", "Scales and arpeggios, 20 minutes",
        "Recorded myself playing and listened back", "Worked on the tricky bar in the second movement",
        "Sight-reading practice", "Played the whole nocturne through without stopping",
        "Metronome at 80, then 90", "Hands separately on the left-hand run", "Learned a jazz voicing from a video",
        "Played for my neighbor's kid, who clapped", "Memorized the first 16 bars",
        "Ear training app, 15 minutes", "Slow practice on the Bach invention",
        "Tuned up my keyboard's pedal and practiced pedaling", "Played duets with my sister over video",
        "Practiced in the morning before work for once", "Worked on dynamics, made the quiet parts quiet",
        "Transcribed a melody from a film I like", "Chord progressions in every key",
    )),
    Person("demo_omar", "Omar Mockford", "UTC", (
        "Cooked dinner at home", "Meal-prepped lunches for the week", "Drank 2 liters of water",
        "Tried a new vegetarian recipe", "No takeout today", "Baked bread from scratch",
        "Packed a lunch instead of buying one", "Made soup with what was left in the fridge",
        "Ate a vegetable at every meal", "Made overnight oats for the next three days",
        "Cooked for friends, six people", "Learned to properly dice an onion",
        "Bought groceries with a list and stuck to it", "Made a curry from my grandmother's recipe",
        "Breakfast at home every day this week so far", "Swapped soda for sparkling water",
        "Roasted a tray of vegetables for the week", "Tried tofu again. It was good this time",
        "Made fresh pasta, messy but worth it", "Cooked rice that wasn't mushy",
        "Lunch salad that actually kept me full",
    )),
)

# Posts don't repeat a text within this many days of the same person's last use of it.
NO_REPEAT_DAYS = 10
# Pinned texts: (username, days ago) -> the first post that day. Maya's 7th day in a row reads as a milestone.
PINNED: dict[tuple[str, int], str] = {
    ("demo_maya", 7): "One full week of moving every day. Celebrated with an easy 5k",
}

# Accepted friendships (both directions) and pending requests (requester, target).
FRIENDS: tuple[tuple[str, str], ...] = (
    ("demo_maya", "demo_theo"), ("demo_maya", "demo_jonas"), ("demo_maya", "demo_lena"),
    ("demo_maya", "demo_priya"), ("demo_theo", "demo_jonas"), ("demo_jonas", "demo_omar"),
    ("demo_lena", "demo_omar"), ("demo_priya", "demo_lena"),
)
PENDING: tuple[tuple[str, str], ...] = (("demo_omar", "demo_maya"), ("demo_theo", "demo_priya"))

NEW_USER = "demo_priya"


def day_offsets(username: str, rng: random.Random) -> set[int]:
    """Days ago (0 = today in the user's zone) on which this user posts."""
    window = range(WINDOW_DAYS)
    if username == "demo_maya":  # exactly 14 in a row ending today, a gap, then most earlier days
        return set(range(14)) | {d for d in range(15, WINDOW_DAYS) if rng.random() < 0.7}
    if username == "demo_theo":  # 9-day run that ended 4 days ago: broken
        return set(range(4, 13)) | {d for d in range(14, WINDOW_DAYS) if rng.random() < 0.5}
    if username == "demo_priya":  # joined today
        return {0}
    if username == "demo_jonas":  # yesterday back 5 days, not yet today: alive at 5
        return set(range(1, 6)) | {d for d in range(7, WINDOW_DAYS) if rng.random() < 0.75}
    if username == "demo_lena":  # on and off, but posted today
        return {0} | {d for d in window if d > 1 and rng.random() < 0.4}
    if username == "demo_omar":  # 3 in a row
        return set(range(3)) | {d for d in range(4, WINDOW_DAYS) if rng.random() < 0.55}
    raise KeyError(username)


def local_moment(tz: str, day: date, now: datetime, rng: random.Random) -> datetime:
    """A daytime moment on ``day`` in ``tz`` as aware UTC, never later than ``now``."""
    zone = ZoneInfo(tz)
    local = datetime.combine(day, time(rng.randint(6, 21), rng.randint(0, 59), rng.randint(0, 59)), tzinfo=zone)
    moment = local.astimezone(UTC)
    fallback = rng.uniform(0.3, 0.9)  # always drawn, so the time of day doesn't change later random picks
    if moment >= now:  # today, and that hour hasn't come yet: pick a time between midnight and now
        midnight = datetime.combine(day, time(0), tzinfo=zone).astimezone(UTC)
        moment = midnight + (now - midnight) * fallback
    return moment


def is_sqlite(url: str) -> bool:
    return url.split(":", 1)[0].split("+", 1)[0] == "sqlite"


def existing_demo_users(session: Session) -> list[User]:
    names = [p.username for p in PEOPLE]
    emails = [f"{p.username}@example.com" for p in PEOPLE]
    return list(session.exec(select(User).where(or_(col(User.username).in_(names), col(User.email).in_(emails)))).all())


def remove_demo(session: Session, users: Sequence[User]) -> None:
    """Delete the demo users and everything that hangs off them. Other users' rows are left alone."""
    ids = [u.id for u in users]
    post_ids = list(session.exec(select(Post.id).where(col(Post.author_id).in_(ids))).all())
    session.exec(delete(Cheer).where(or_(col(Cheer.user_id).in_(ids), col(Cheer.post_id).in_(post_ids))))
    session.exec(delete(Post).where(col(Post.author_id).in_(ids)))
    session.exec(delete(Friendship).where(or_(col(Friendship.user_low).in_(ids), col(Friendship.user_high).in_(ids))))
    session.exec(delete(User).where(col(User.id).in_(ids)))
    session.commit()


def seed(session: Session, now: datetime, rng: random.Random) -> dict[str, dict]:
    """Insert the demo. Returns per-user stats for the summary."""
    plans: dict[str, list[datetime]] = {}
    for person in PEOPLE:
        today = local_date_for(person.tz, now)
        moments: list[datetime] = []
        for d in sorted(day_offsets(person.username, rng), reverse=True):
            day = today - timedelta(days=d)
            moments.append(local_moment(person.tz, day, now, rng))
            if rng.random() < 0.15:  # now and then a second post the same day
                extra = local_moment(person.tz, day, now, rng)
                if local_date_for(person.tz, extra) == day:
                    moments.append(extra)
        plans[person.username] = sorted(moments)

    users: dict[str, User] = {}
    for person in PEOPLE:
        first = plans[person.username][0]
        if person.username == NEW_USER:
            joined = first - timedelta(minutes=rng.randint(20, 90))
        else:
            joined = now - timedelta(days=WINDOW_DAYS + rng.randint(3, 40), hours=rng.randint(0, 23))
        users[person.username] = User(
            username=person.username, email=f"{person.username}@example.com", display_name=person.display_name,
            password_hash=hash_password(DEMO_PASSWORD), tz=person.tz, created_at=min(joined, first),
        )
    session.add_all(users.values())
    session.flush()

    def friendship(a: str, b: str, accepted: bool) -> Friendship:
        ua, ub = users[a], users[b]
        start = max(ua.created_at, ub.created_at)
        created = min(start + timedelta(hours=rng.randint(1, 48)), now - timedelta(minutes=5))
        created = max(created, start)
        low, high = sorted((ua.id, ub.id))
        responded = min(created + timedelta(minutes=rng.randint(5, 600)), now) if accepted else None
        return Friendship(user_low=low, user_high=high, requester_id=ua.id,
                          status="accepted" if accepted else "pending", created_at=created, responded_at=responded)

    session.add_all([friendship(a, b, True) for a, b in FRIENDS] + [friendship(a, b, False) for a, b in PENDING])

    friends_of: dict[str, set[str]] = {p.username: set() for p in PEOPLE}
    for a, b in FRIENDS:
        friends_of[a].add(b)
        friends_of[b].add(a)

    posts: list[tuple[Post, str]] = []
    for person in PEOPLE:
        today = local_date_for(person.tz, now)
        last_used: dict[str, date] = {}
        pinned_days: set[date] = set()
        for i, moment in enumerate(plans[person.username]):
            day = local_date_for(person.tz, moment)
            pin = PINNED.get((person.username, (today - day).days))
            if person.username == NEW_USER:  # the new user's posts tell a story in order
                text = person.texts[i % len(person.texts)]
            elif pin and day not in pinned_days:
                text = pin
                pinned_days.add(day)
            else:  # random, but nothing the same person said in the last NO_REPEAT_DAYS days
                fresh = [t for t in person.texts if t not in last_used or (day - last_used[t]).days >= NO_REPEAT_DAYS]
                text = rng.choice(fresh or list(person.texts))
            last_used[text] = day
            post = Post(author_id=users[person.username].id, text=text, created_at=moment,
                        local_date=local_date_for(person.tz, moment))
            posts.append((post, person.username))
    session.add_all(p for p, _ in posts)
    session.flush()

    cheers = 0
    for post, author in posts:
        for fan in sorted(friends_of[author]):
            if rng.random() >= 0.4:
                continue
            when = min(post.created_at + timedelta(minutes=rng.randint(3, 600)), now - timedelta(seconds=30))
            if when <= post.created_at or when < users[fan].created_at:
                continue
            session.add(Cheer(post_id=post.id, user_id=users[fan].id, created_at=when))
            cheers += 1
    session.commit()

    stats: dict[str, dict] = {}
    for person in PEOPLE:
        dates = [p.local_date for p, author in posts if author == person.username]
        info = personal_streak(dates, local_date_for(person.tz, now))
        stats[person.username] = {"person": person, "posts": len(dates), "current": info.current, "longest": info.longest}
    stats["_totals"] = {"posts": len(posts), "cheers": cheers, "friends": len(FRIENDS), "pending": len(PENDING)}
    return stats


def main(argv: Sequence[str] | None = None, env: Mapping[str, str] | None = None, now: datetime | None = None) -> int:
    parser = argparse.ArgumentParser(description="Seed a local Stride database with demo data.")
    parser.add_argument("--reset", action="store_true", help="remove existing demo users and their data first")
    parser.add_argument("--force", action="store_true", help="allow a non-SQLite STRIDE_DATABASE_URL")
    args = parser.parse_args(argv)
    env = os.environ if env is None else env
    url = env.get("STRIDE_DATABASE_URL") or DEFAULT_URL

    if url in ("sqlite://", "sqlite:///:memory:"):
        print("seed_demo: refusing an in-memory database; the demo would vanish at exit", file=sys.stderr)
        return 2
    if not is_sqlite(url) and not args.force:
        print("seed_demo: STRIDE_DATABASE_URL is not SQLite; refusing to seed it (pass --force if you mean it)",
              file=sys.stderr)
        return 2

    now = (now or datetime.now(UTC)).astimezone(UTC)
    engine = make_engine(url)
    try:
        create_tables(engine)
        with Session(engine) as session:
            found = existing_demo_users(session)
            if found and not args.reset:
                names = ", ".join(sorted(u.username for u in found))
                print(f"seed_demo: demo users already exist ({names}); pass --reset to replace them", file=sys.stderr)
                return 1
            if found:
                remove_demo(session, found)
                print(f"removed {len(found)} existing demo users and their posts, cheers and friendships")
            stats = seed(session, now, random.Random(SEED))
    finally:
        engine.dispose()

    totals = stats.pop("_totals")
    where = url.split("///", 1)[-1] if is_sqlite(url) else url.split("@")[-1]
    print(f"seeded {where}: {len(PEOPLE)} users, {totals['friends']} friendships, {totals['pending']} pending requests, "
          f"{totals['posts']} posts, {totals['cheers']} cheers")
    print(f"demo password for every demo user: {DEMO_PASSWORD}")
    print(f"{'username':<12} {'name':<18} {'time zone':<20} {'posts':>5} {'streak':>6} {'best':>5}")
    for s in stats.values():
        p = s["person"]
        print(f"{p.username:<12} {p.display_name:<18} {p.tz:<20} {s['posts']:>5} {s['current']:>6} {s['longest']:>5}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
