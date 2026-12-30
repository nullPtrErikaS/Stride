from __future__ import annotations

from datetime import UTC, datetime, timedelta

import pytest
from fastapi.testclient import TestClient

from stride_api.config import Settings
from stride_api.main import create_app

TEST_SECRET = "t" * 40


class FakeClock:
    """Controllable UTC clock for tests."""

    def __init__(self, start: datetime = datetime(2026, 6, 15, 17, 0, tzinfo=UTC)):
        self.now = start

    def __call__(self) -> datetime:
        return self.now

    def advance(self, **kwargs) -> None:
        self.now = self.now + timedelta(**kwargs)

    def set(self, value: datetime) -> None:
        self.now = value


@pytest.fixture()
def clock() -> FakeClock:
    return FakeClock()


@pytest.fixture()
def settings() -> Settings:
    return Settings(secret_key=TEST_SECRET, database_url="sqlite://", token_minutes=60)


@pytest.fixture()
def app(settings, clock):
    return create_app(settings, clock=clock)


class FlushingClient(TestClient):
    """After every HTTP call, wait for live-update delivery so tests see a settled state."""

    def request(self, *args, **kwargs):
        response = super().request(*args, **kwargs)
        broker = getattr(self.app.state, "broker", None)
        if broker is not None and hasattr(broker, "flush"):
            assert broker.flush(), "live delivery did not finish"
        return response


@pytest.fixture()
def client(app):
    with FlushingClient(app) as c:
        yield c


def register(client, username: str, *, password: str = "password123", tz: str = "UTC", email: str | None = None):
    r = client.post("/auth/register", json={"username": username, "email": email or f"{username}@example.com", "password": password, "tz": tz})
    assert r.status_code == 201, r.text
    return r.json()


def login(client, ident: str, password: str = "password123") -> str:
    r = client.post("/auth/login", data={"username": ident, "password": password})
    assert r.status_code == 200, r.text
    return r.json()["access_token"]


def auth_headers(token: str) -> dict[str, str]:
    return {"Authorization": f"Bearer {token}"}


@pytest.fixture()
def make_user(client):
    """Register + log in. Returns (user_json, headers)."""

    def _make(username: str, **kw):
        user = register(client, username, **kw)
        return user, auth_headers(login(client, username, kw.get("password", "password123")))

    return _make
