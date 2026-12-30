"""Database tables."""

from __future__ import annotations

from datetime import date, datetime

from sqlalchemy import CheckConstraint, Index, UniqueConstraint
from sqlmodel import Field, SQLModel


class User(SQLModel, table=True):
    id: int | None = Field(default=None, primary_key=True)
    username: str = Field(index=True, unique=True, max_length=20)
    email: str = Field(index=True, unique=True, max_length=254)
    display_name: str = Field(max_length=50)
    password_hash: str
    tz: str = Field(default="UTC", max_length=64)
    created_at: datetime  # aware UTC


class Friendship(SQLModel, table=True):
    """One row per pair of users. user_low < user_high keeps the pair unique in either direction."""

    __table_args__ = (
        UniqueConstraint("user_low", "user_high", name="uq_friend_pair"),
        CheckConstraint("user_low < user_high", name="ck_friend_order"),
        CheckConstraint("status IN ('pending', 'accepted')", name="ck_friend_status"),
    )
    id: int | None = Field(default=None, primary_key=True)
    user_low: int = Field(foreign_key="user.id", index=True)
    user_high: int = Field(foreign_key="user.id", index=True)
    requester_id: int = Field(foreign_key="user.id")
    status: str = Field(default="pending", max_length=10)  # "pending" | "accepted"
    created_at: datetime
    responded_at: datetime | None = None


class Post(SQLModel, table=True):
    __table_args__ = (Index("ix_post_author_created", "author_id", "created_at"),)
    id: int | None = Field(default=None, primary_key=True)
    author_id: int = Field(foreign_key="user.id", index=True)
    text: str = Field(max_length=280)
    created_at: datetime = Field(index=True)  # aware UTC
    local_date: date  # calendar day in the author's zone when posted


class Cheer(SQLModel, table=True):
    __table_args__ = (UniqueConstraint("post_id", "user_id", name="uq_cheer"),)
    id: int | None = Field(default=None, primary_key=True)
    post_id: int = Field(foreign_key="post.id", index=True)
    user_id: int = Field(foreign_key="user.id", index=True)
    created_at: datetime
