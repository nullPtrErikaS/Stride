"""Request and response bodies."""

from __future__ import annotations

from datetime import date
from typing import Annotated

from pydantic import AfterValidator, BaseModel, BeforeValidator, ConfigDict, EmailStr, Field, StringConstraints

from .timeutil import UTCDateTime, valid_tz

def _norm_username(value: object) -> object:
    return value.strip().lower() if isinstance(value, str) else value


Username = Annotated[str, BeforeValidator(_norm_username), StringConstraints(pattern=r"^[a-z0-9_]{3,20}$")]
DisplayName = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=50)]
TimeZone = Annotated[str, AfterValidator(valid_tz)]


class RegisterIn(BaseModel):
    username: Username
    email: EmailStr
    password: Annotated[str, Field(min_length=8, max_length=128)]
    display_name: DisplayName | None = None
    tz: TimeZone = "UTC"


class MeUpdate(BaseModel):
    display_name: DisplayName | None = None
    tz: TimeZone | None = None


class TokenOut(BaseModel):
    access_token: str
    token_type: str = "bearer"
    expires_in: int


class StreakOut(BaseModel):
    current: int
    longest: int
    alive: bool
    last_date: date | None


class UserPublic(BaseModel):
    """What anyone signed in may see about a user. Never includes email."""

    model_config = ConfigDict(from_attributes=True)
    id: int
    username: str
    display_name: str


class UserMe(UserPublic):
    email: str
    tz: str
    created_at: UTCDateTime
    streak: StreakOut
