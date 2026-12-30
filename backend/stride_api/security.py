"""Password hashing (Argon2 via pwdlib) and JWT access tokens (PyJWT)."""

from __future__ import annotations

from datetime import datetime, timedelta

import jwt
from pwdlib import PasswordHash

_hasher = PasswordHash.recommended()
# Used to spend the same time when a login names an unknown user.
_DUMMY_HASH = _hasher.hash("stride-dummy-password")


def hash_password(password: str) -> str:
    return _hasher.hash(password)


def verify_password(password: str, password_hash: str | None) -> bool:
    if password_hash is None:
        _hasher.verify(password, _DUMMY_HASH)
        return False
    return _hasher.verify(password, password_hash)


class TokenError(Exception):
    """Token missing, malformed, expired or signed with another key."""


def create_access_token(user_id: int, *, secret: str, minutes: int, now: datetime, algorithm: str = "HS256") -> str:
    payload = {"sub": str(user_id), "iat": int(now.timestamp()), "exp": int((now + timedelta(minutes=minutes)).timestamp()), "typ": "access"}
    return jwt.encode(payload, secret, algorithm=algorithm)


def decode_access_token(token: str, *, secret: str, now: datetime, algorithm: str = "HS256") -> tuple[int, int]:
    """Return (user_id, exp). Raises TokenError on any problem.

    Expiry is checked against the app clock (``now``), not PyJWT's wall clock, so there is one clock.
    """
    try:
        payload = jwt.decode(token, secret, algorithms=[algorithm], options={"verify_exp": False, "verify_iat": False, "verify_nbf": False, "require": ["sub", "exp"]})
    except jwt.InvalidTokenError as exc:
        raise TokenError(str(exc)) from exc
    if payload.get("typ") != "access":
        raise TokenError("wrong token type")
    exp = payload["exp"]
    if not isinstance(exp, int) or exp <= int(now.timestamp()):
        raise TokenError("token expired")
    try:
        return int(payload["sub"]), exp
    except (TypeError, ValueError) as exc:
        raise TokenError("bad subject") from exc
