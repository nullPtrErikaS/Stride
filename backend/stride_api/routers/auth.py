"""Sign up, log in, and the signed-in user's own profile."""

from __future__ import annotations

from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, status
from fastapi.security import OAuth2PasswordRequestForm
from sqlalchemy.exc import IntegrityError
from sqlmodel import col, func, or_, select

from ..deps import ClockDep, CurrentUser, SessionDep, SettingsDep
from ..models import Post, User
from ..schemas import MeUpdate, RegisterIn, StreakOut, TokenOut, UserMe
from ..security import create_access_token, hash_password, verify_password
from ..streaks import personal_streak, today_in
from ..timeutil import to_db

router = APIRouter(tags=["auth"])

_IN_USE = HTTPException(status_code=status.HTTP_409_CONFLICT, detail="Username or email already in use")


def user_streak(session, user: User, now) -> StreakOut:
    dates = session.exec(select(Post.local_date).where(Post.author_id == user.id).distinct()).all()
    info = personal_streak(dates, today_in(user.tz, now))
    return StreakOut(current=info.current, longest=info.longest, alive=info.alive, last_date=info.last_date)


def me_out(session, user: User, now) -> UserMe:
    return UserMe(
        id=user.id, username=user.username, display_name=user.display_name, email=user.email,
        tz=user.tz, created_at=user.created_at, streak=user_streak(session, user, now),
    )


@router.post("/auth/register", response_model=UserMe, status_code=status.HTTP_201_CREATED)
def register(body: RegisterIn, session: SessionDep, clock: ClockDep) -> UserMe:
    email = body.email.lower()
    taken = session.exec(
        select(User).where(or_(User.username == body.username, func.lower(User.email) == email))
    ).first()
    if taken is not None:
        # One message for both cases. Sign-up still reveals that an email is in use (as most sites do).
        raise _IN_USE
    now = clock()
    user = User(
        username=body.username, email=email, display_name=body.display_name or body.username,
        password_hash=hash_password(body.password), tz=body.tz, created_at=to_db(now),
    )
    session.add(user)
    try:
        session.commit()
    except IntegrityError:
        # Two sign-ups for the same name or email at once: the second loses the race.
        session.rollback()
        raise _IN_USE from None
    session.refresh(user)
    return me_out(session, user, now)


@router.post("/auth/login", response_model=TokenOut)
def login(
    form: Annotated[OAuth2PasswordRequestForm, Depends()], session: SessionDep, settings: SettingsDep, clock: ClockDep
) -> TokenOut:
    """OAuth2 password form. `username` may be the username or the email."""
    ident = form.username.strip().lower()
    user = session.exec(
        select(User).where(or_(col(User.username) == ident, func.lower(User.email) == ident))
    ).first()
    if not verify_password(form.password, user.password_hash if user else None) or user is None:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED, detail="Wrong username or password",
            headers={"WWW-Authenticate": "Bearer"},
        )
    token = create_access_token(user.id, secret=settings.secret_key, minutes=settings.token_minutes, now=clock(), algorithm=settings.jwt_algorithm)
    return TokenOut(access_token=token, expires_in=settings.token_minutes * 60)


@router.get("/me", response_model=UserMe)
def read_me(user: CurrentUser, session: SessionDep, clock: ClockDep) -> UserMe:
    return me_out(session, user, clock())


@router.patch("/me", response_model=UserMe)
def update_me(body: MeUpdate, user: CurrentUser, session: SessionDep, clock: ClockDep) -> UserMe:
    if body.display_name is not None:
        user.display_name = body.display_name
    if body.tz is not None:
        user.tz = body.tz
    session.add(user)
    session.commit()
    session.refresh(user)
    return me_out(session, user, clock())
