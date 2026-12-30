"""Settings read from environment variables."""

from __future__ import annotations

import os
import re
from dataclasses import dataclass, field

_MIN_SECRET_LEN = 32


@dataclass(frozen=True)
class Settings:
    secret_key: str = field(repr=False)
    database_url: str = "sqlite:///./stride.db"
    cors_origins: tuple[str, ...] = ("http://localhost:3000",)
    token_minutes: int = 60
    # Optional regex of extra allowed origins, e.g. for a host's preview URLs. Unset means none.
    cors_origin_regex: str | None = None
    jwt_algorithm: str = field(default="HS256")

    def __post_init__(self) -> None:
        if len(self.secret_key) < _MIN_SECRET_LEN:
            raise ValueError(
                f"STRIDE_SECRET_KEY must be at least {_MIN_SECRET_LEN} characters "
                "(make one with: openssl rand -hex 32)"
            )
        if self.token_minutes <= 0:
            raise ValueError("STRIDE_TOKEN_MINUTES must be positive")
        if self.cors_origin_regex is not None:
            try:
                re.compile(self.cors_origin_regex)
            except re.error as exc:
                raise ValueError(f"STRIDE_CORS_ORIGIN_REGEX is not a valid regex: {exc}") from exc


def settings_from_env(env: dict[str, str] | None = None) -> Settings:
    """Build Settings from env vars. STRIDE_SECRET_KEY is required; the app won't start without it."""
    env = dict(os.environ) if env is None else env
    secret = env.get("STRIDE_SECRET_KEY", "")
    if not secret:
        raise RuntimeError("STRIDE_SECRET_KEY is not set (make one with: openssl rand -hex 32)")
    origins = tuple(o.strip() for o in env.get("STRIDE_CORS_ORIGINS", "http://localhost:3000").split(",") if o.strip())
    return Settings(
        secret_key=secret,
        database_url=env.get("STRIDE_DATABASE_URL", "sqlite:///./stride.db"),
        cors_origins=origins,
        token_minutes=int(env.get("STRIDE_TOKEN_MINUTES", "60")),
        cors_origin_regex=env.get("STRIDE_CORS_ORIGIN_REGEX", "").strip() or None,
    )
