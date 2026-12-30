"""User search, profiles, friend requests and friendships (B4)."""

from __future__ import annotations

from typing import Annotated

from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm.exc import StaleDataError
from fastapi import APIRouter, HTTPException, Query, Response, status
from sqlmodel import col, func, or_, select

from ..deps import ClockDep, CurrentUser, SessionDep
from ..models import Friendship, User
from ..schemas import (
    FriendOut, FriendRequestIn, FriendRequestOut, FriendRequestsOut, PendingRequestOut, ProfileOut, UserSearchItem,
)
from ..social import (
    ACCEPTED, PENDING, friend_streak_out, friendship_between, other_side, pair, post_dates, public,
    relationship_of, rows_for, user_or_404,
)
from ..timeutil import to_db
from .auth import user_streak

router = APIRouter(tags=["friends"])

_NO_REQUEST = HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="No pending request from that user")


def _like_prefix(q: str) -> str:
    escaped = q.lower().replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")
    return escaped + "%"


@router.get("/users/search", response_model=list[UserSearchItem])
def search_users(
    me: CurrentUser, session: SessionDep, q: Annotated[str, Query(min_length=1, max_length=20)]
) -> list[UserSearchItem]:
    q = q.strip()
    if not q:
        raise HTTPException(status_code=422, detail="q must not be blank")
    pattern = _like_prefix(q)
    users = session.exec(
        select(User)
        .where(
            User.id != me.id,
            or_(func.lower(User.username).like(pattern, escape="\\"), func.lower(User.display_name).like(pattern, escape="\\")),
        )
        .order_by(col(User.username))
        .limit(20)
    ).all()
    rows = {other_side(r, me.id): r for r in rows_for(session, me.id, [u.id for u in users])}
    return [
        UserSearchItem(id=u.id, username=u.username, display_name=u.display_name,
                       relationship=relationship_of(rows.get(u.id), me.id))
        for u in users
    ]


@router.get("/users/{username}", response_model=ProfileOut)
def profile(username: str, me: CurrentUser, session: SessionDep, clock: ClockDep) -> ProfileOut:
    user = user_or_404(session, username)
    now = clock()
    if user.id == me.id:
        relationship, fstreak = "self", None
    else:
        relationship = relationship_of(friendship_between(session, me.id, user.id), me.id)
        fstreak = None
        if relationship == "friends":
            fstreak = friend_streak_out(me, user, post_dates(session, [me.id, user.id]), now)
    return ProfileOut(
        id=user.id, username=user.username, display_name=user.display_name, relationship=relationship,
        streak=user_streak(session, user, now) if relationship in ("self", "friends") else None,
        friend_streak=fstreak,
    )


@router.post("/friends/requests", response_model=FriendRequestOut, status_code=status.HTTP_201_CREATED)
def send_request(
    body: FriendRequestIn, me: CurrentUser, session: SessionDep, clock: ClockDep, response: Response
) -> FriendRequestOut:
    other = user_or_404(session, body.username)
    if other.id == me.id:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="You can't friend yourself")
    row = friendship_between(session, me.id, other.id)
    now = to_db(clock())
    if row is not None:
        if row.status == ACCEPTED:
            raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="Already friends")
        if row.requester_id == me.id:
            raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="Request already sent")
        # They already asked me: sending one back accepts theirs.
        row.status, row.responded_at = ACCEPTED, now
        response.status_code = status.HTTP_200_OK
    else:
        low, high = pair(me.id, other.id)
        row = Friendship(user_low=low, user_high=high, requester_id=me.id, status=PENDING, created_at=now)
    session.add(row)
    try:
        session.commit()
    except IntegrityError:
        # A crossed or doubled request landed first.
        session.rollback()
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="Request already exists") from None
    session.refresh(row)
    return FriendRequestOut(user=public(other), status=row.status, created_at=row.created_at)


def _incoming_pending(session, me: User, username: str) -> tuple[User, Friendship]:
    other = session.exec(select(User).where(User.username == username.strip().lower())).first()
    if other is None or other.id == me.id:
        raise _NO_REQUEST
    row = friendship_between(session, me.id, other.id)
    if row is None or row.status != PENDING or row.requester_id != other.id:
        raise _NO_REQUEST
    return other, row


@router.post("/friends/requests/{username}/accept", response_model=FriendOut)
def accept_request(username: str, me: CurrentUser, session: SessionDep, clock: ClockDep) -> FriendOut:
    other, row = _incoming_pending(session, me, username)
    now = clock()
    row.status, row.responded_at = ACCEPTED, to_db(now)
    session.add(row)
    try:
        session.commit()
    except StaleDataError:
        # The request was cancelled or declined while we were accepting it.
        session.rollback()
        raise _NO_REQUEST from None
    session.refresh(row)
    dates = post_dates(session, [me.id, other.id])
    return FriendOut(user=public(other), since=row.responded_at, friend_streak=friend_streak_out(me, other, dates, now))


@router.post("/friends/requests/{username}/decline", status_code=status.HTTP_204_NO_CONTENT)
def decline_request(username: str, me: CurrentUser, session: SessionDep) -> Response:
    _other, row = _incoming_pending(session, me, username)
    session.delete(row)
    session.commit()
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.delete("/friends/requests/{username}", status_code=status.HTTP_204_NO_CONTENT)
def cancel_request(username: str, me: CurrentUser, session: SessionDep) -> Response:
    other = session.exec(select(User).where(User.username == username.strip().lower())).first()
    row = friendship_between(session, me.id, other.id) if other is not None and other.id != me.id else None
    if row is None or row.status != PENDING or row.requester_id != me.id:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="No outgoing request to that user")
    session.delete(row)
    session.commit()
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.delete("/friends/{username}", status_code=status.HTTP_204_NO_CONTENT)
def unfriend(username: str, me: CurrentUser, session: SessionDep) -> Response:
    other = session.exec(select(User).where(User.username == username.strip().lower())).first()
    row = friendship_between(session, me.id, other.id) if other is not None and other.id != me.id else None
    if row is None or row.status != ACCEPTED:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Not friends with that user")
    session.delete(row)
    session.commit()
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.get("/friends", response_model=list[FriendOut])
def list_friends(me: CurrentUser, session: SessionDep, clock: ClockDep) -> list[FriendOut]:
    rows = [r for r in rows_for(session, me.id) if r.status == ACCEPTED]
    ids = [other_side(r, me.id) for r in rows]
    users = {u.id: u for u in session.exec(select(User).where(col(User.id).in_(ids))).all()} if ids else {}
    dates = post_dates(session, [me.id, *ids])
    now = clock()
    out = [
        FriendOut(user=public(users[other_side(r, me.id)]), since=r.responded_at or r.created_at,
                  friend_streak=friend_streak_out(me, users[other_side(r, me.id)], dates, now))
        for r in rows
    ]
    return sorted(out, key=lambda f: f.user.username)


@router.get("/friends/requests", response_model=FriendRequestsOut)
def list_requests(me: CurrentUser, session: SessionDep) -> FriendRequestsOut:
    rows = [r for r in rows_for(session, me.id) if r.status == PENDING]
    ids = [other_side(r, me.id) for r in rows]
    users = {u.id: u for u in session.exec(select(User).where(col(User.id).in_(ids))).all()} if ids else {}
    incoming, outgoing = [], []
    for r in sorted(rows, key=lambda r: (r.created_at, r.id)):
        item = PendingRequestOut(user=public(users[other_side(r, me.id)]), created_at=r.created_at)
        (outgoing if r.requester_id == me.id else incoming).append(item)
    return FriendRequestsOut(incoming=incoming, outgoing=outgoing)
