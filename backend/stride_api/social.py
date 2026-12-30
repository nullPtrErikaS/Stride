"""Shared helpers for friends, visibility, friend streaks, post output and feed paging."""

from __future__ import annotations

import base64
import binascii
import json
from collections.abc import Iterable, Sequence
from datetime import date, datetime

from fastapi import HTTPException, status
from sqlmodel import Session, and_, col, func, or_, select

from .models import Cheer, Friendship, Post, User
from .schemas import PostOut, StreakOut, UserPublic
from .streaks import StreakInfo, friend_streak, today_in
from .timeutil import as_utc

PENDING = "pending"
ACCEPTED = "accepted"


# ---------- users and friendships ----------

def pair(a: int, b: int) -> tuple[int, int]:
    return (a, b) if a < b else (b, a)


def user_or_404(session: Session, username: str) -> User:
    user = session.exec(select(User).where(User.username == username.strip().lower())).first()
    if user is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="User not found")
    return user


def friendship_between(session: Session, a: int, b: int) -> Friendship | None:
    low, high = pair(a, b)
    return session.exec(select(Friendship).where(Friendship.user_low == low, Friendship.user_high == high)).first()


def other_side(row: Friendship, me_id: int) -> int:
    return row.user_high if row.user_low == me_id else row.user_low


def rows_for(session: Session, me_id: int, other_ids: Iterable[int] | None = None) -> list[Friendship]:
    """All friendship rows touching me (optionally only with the given users)."""
    stmt = select(Friendship).where(or_(Friendship.user_low == me_id, Friendship.user_high == me_id))
    rows = session.exec(stmt).all()
    if other_ids is None:
        return list(rows)
    wanted = set(other_ids)
    return [r for r in rows if other_side(r, me_id) in wanted]


def friend_ids(session: Session, me_id: int) -> list[int]:
    return [other_side(r, me_id) for r in rows_for(session, me_id) if r.status == ACCEPTED]


def relationship_of(row: Friendship | None, me_id: int) -> str:
    if row is None:
        return "none"
    if row.status == ACCEPTED:
        return "friends"
    return "outgoing" if row.requester_id == me_id else "incoming"


def are_friends(session: Session, a: int, b: int) -> bool:
    row = friendship_between(session, a, b)
    return row is not None and row.status == ACCEPTED


def can_see_posts_of(session: Session, viewer_id: int, author_id: int) -> bool:
    """A viewer sees their own posts and those of accepted friends. Pending requests grant nothing."""
    return viewer_id == author_id or are_friends(session, viewer_id, author_id)


def public(user: User) -> UserPublic:
    return UserPublic(id=user.id, username=user.username, display_name=user.display_name)


# ---------- streaks ----------

def streak_out(info: StreakInfo) -> StreakOut:
    return StreakOut(current=info.current, longest=info.longest, alive=info.alive, last_date=info.last_date)


def post_dates(session: Session, user_ids: Sequence[int]) -> dict[int, list[date]]:
    """Distinct local post dates per user, in one query."""
    out: dict[int, list[date]] = {uid: [] for uid in user_ids}
    rows = session.exec(
        select(Post.author_id, Post.local_date).where(col(Post.author_id).in_(list(user_ids))).distinct()
    ).all()
    for author_id, local_date in rows:
        out[author_id].append(local_date)
    return out


def friend_streak_out(a: User, b: User, dates: dict[int, list[date]], now: datetime) -> StreakOut:
    info = friend_streak(dates[a.id], dates[b.id], today_in(a.tz, now), today_in(b.tz, now))
    return streak_out(info)


# ---------- posts ----------

def posts_out(session: Session, posts: Sequence[Post], viewer_id: int) -> list[PostOut]:
    """Build PostOut for many posts with a fixed number of queries (authors, counts, my cheers)."""
    if not posts:
        return []
    post_ids = [p.id for p in posts]
    author_ids = {p.author_id for p in posts}
    authors = {u.id: u for u in session.exec(select(User).where(col(User.id).in_(author_ids))).all()}
    counts = dict(
        session.exec(
            select(Cheer.post_id, func.count(Cheer.id)).where(col(Cheer.post_id).in_(post_ids)).group_by(Cheer.post_id)
        ).all()
    )
    mine = set(
        session.exec(select(Cheer.post_id).where(col(Cheer.post_id).in_(post_ids), Cheer.user_id == viewer_id)).all()
    )
    return [
        PostOut(
            id=p.id, author=public(authors[p.author_id]), text=p.text, created_at=p.created_at,
            local_date=p.local_date, cheer_count=counts.get(p.id, 0), cheered_by_me=p.id in mine,
        )
        for p in posts
    ]


# ---------- keyset paging ----------

_BAD_CURSOR = HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Invalid cursor")


def encode_cursor(created_at: datetime, post_id: int) -> str:
    raw = json.dumps([as_utc(created_at).isoformat(), post_id], separators=(",", ":")).encode()
    return base64.urlsafe_b64encode(raw).decode().rstrip("=")


def decode_cursor(cursor: str) -> tuple[datetime, int]:
    try:
        raw = base64.urlsafe_b64decode(cursor + "=" * (-len(cursor) % 4))
        stamp, post_id = json.loads(raw)
        if not isinstance(stamp, str) or not isinstance(post_id, int) or isinstance(post_id, bool):
            raise ValueError("bad cursor shape")
        if not 0 < post_id < 2**63:
            raise ValueError("post id out of range")
        when = datetime.fromisoformat(stamp)
        if when.tzinfo is None:
            raise ValueError("cursor time has no offset")
        when = as_utc(when)
    except (binascii.Error, ValueError, TypeError, UnicodeDecodeError, OverflowError):
        raise _BAD_CURSOR from None
    return when, post_id


def page_posts(
    session: Session, author_ids: Sequence[int], viewer_id: int, cursor: str | None, limit: int
) -> tuple[list[PostOut], str | None]:
    """Newest first by (created_at, id); returns one page and the cursor for the next, if any."""
    stmt = select(Post).where(col(Post.author_id).in_(list(author_ids)))
    if cursor:
        when, post_id = decode_cursor(cursor)
        stmt = stmt.where(
            or_(col(Post.created_at) < when, and_(col(Post.created_at) == when, col(Post.id) < post_id))
        )
    stmt = stmt.order_by(col(Post.created_at).desc(), col(Post.id).desc()).limit(limit + 1)
    rows = list(session.exec(stmt).all())
    has_more = len(rows) > limit
    rows = rows[:limit]
    next_cursor = encode_cursor(rows[-1].created_at, rows[-1].id) if has_more else None
    return posts_out(session, rows, viewer_id), next_cursor
