"""UTC helpers. SQLModel stores aware datetimes and returns them in UTC; API output always carries an offset."""

from __future__ import annotations

from datetime import UTC, datetime
from typing import Annotated
from functools import lru_cache
from zoneinfo import ZoneInfo, available_timezones

from pydantic import AfterValidator


def utcnow() -> datetime:
    return datetime.now(UTC)


def as_utc(value: datetime) -> datetime:
    """Treat a naive datetime as UTC; convert an aware one to UTC."""
    return value.replace(tzinfo=UTC) if value.tzinfo is None else value.astimezone(UTC)


def to_db(value: datetime) -> datetime:
    """Normalise to aware UTC before storage."""
    return as_utc(value)


UTCDateTime = Annotated[datetime, AfterValidator(as_utc)]


_NOT_USER_ZONES = {"localtime", "Factory", "posixrules"}


@lru_cache(maxsize=1)
def _zones() -> frozenset[str]:
    return frozenset(
        z for z in available_timezones()
        if z not in _NOT_USER_ZONES and not z.startswith(("right/", "posix/"))
    )


def valid_tz(name: str) -> str:
    """Return name if it's a known IANA zone a person could live in, else raise ValueError.

    Excludes host-dependent or odd entries like "localtime", "Factory" and "right/UTC".
    """
    if not isinstance(name, str) or len(name) > 64 or name not in _zones():
        raise ValueError(f"unknown time zone: {name!r}")
    ZoneInfo(name)  # must load
    return name
