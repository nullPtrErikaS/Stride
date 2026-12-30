"""Streak engine for Stride.

Posts carry a ``local_date`` computed at creation in the poster's time zone.
Everything here works on those calendar dates; only ``today_in`` touches clocks,
and it takes ``now`` as an argument so callers (and tests) control time.
"""

from __future__ import annotations

from collections.abc import Iterable
from dataclasses import dataclass
from datetime import date, datetime, timedelta
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

__all__ = ["StreakInfo", "today_in", "local_date_for", "personal_streak", "friend_streak"]

_ONE_DAY = timedelta(days=1)


@dataclass(frozen=True)
class StreakInfo:
    """Result of a streak calculation.

    current: days in the run ending at last_date, or 0 if that run is no longer alive.
    longest: longest run of consecutive days anywhere in the history.
    """

    current: int
    longest: int
    alive: bool
    last_date: date | None


def today_in(tz_name: str, now: datetime) -> date:
    """Return the calendar date that the aware datetime ``now`` falls on in IANA zone ``tz_name``.

    Raises ValueError for a naive datetime or a zone name that is not a known IANA zone.
    """
    if now.tzinfo is None or now.utcoffset() is None:
        raise ValueError("now must be timezone-aware")
    try:
        zone = ZoneInfo(tz_name)
    except (ZoneInfoNotFoundError, ValueError) as exc:
        raise ValueError(f"unknown time zone: {tz_name!r}") from exc
    return now.astimezone(zone).date()


#: Used when a post is created to stamp its ``local_date``; same rules as ``today_in``.
local_date_for = today_in


def _runs(dates: set[date]) -> tuple[int, int, date | None]:
    """Return (length of run ending at newest date, longest run, newest date) for a set of dates."""
    if not dates:
        return 0, 0, None
    ordered = sorted(dates)
    longest = run = 1
    for prev, cur in zip(ordered, ordered[1:]):
        run = run + 1 if cur - prev == _ONE_DAY else 1
        longest = max(longest, run)
    # After the loop, ``run`` is the length of the run that ends at the newest date.
    return run, longest, ordered[-1]


def _streak(dates: set[date], alive_from: date) -> StreakInfo:
    """Build a StreakInfo; the streak is alive when the newest date is on or after ``alive_from``."""
    tail, longest, last = _runs(dates)
    alive = last is not None and last >= alive_from
    return StreakInfo(current=tail if alive else 0, longest=longest, alive=alive, last_date=last)


def personal_streak(dates: Iterable[date], today: date) -> StreakInfo:
    """Streak over one user's post dates (duplicates merged, dates after ``today`` ignored).

    The current run stays alive while the newest post is today or yesterday.
    """
    kept = {d for d in dates if d <= today}
    return _streak(kept, today - _ONE_DAY)


def friend_streak(
    dates_a: Iterable[date], dates_b: Iterable[date], today_a: date, today_b: date
) -> StreakInfo:
    """Streak over the days BOTH users posted; dates after the later of the two todays are ignored.

    Alive while the newest shared date is on or after the earlier of the two todays minus one day,
    so a friend whose local day is behind is not counted as having missed a day not yet begun.
    """
    cutoff = max(today_a, today_b)
    shared = {d for d in dates_a if d <= cutoff} & {d for d in dates_b if d <= cutoff}
    return _streak(shared, min(today_a, today_b) - _ONE_DAY)
