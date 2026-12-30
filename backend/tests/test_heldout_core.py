"""Held-out reviewer tests for Stride B1/B2/B3. Self-contained (no repo conftest)."""
from __future__ import annotations

from datetime import UTC, date, datetime, timedelta

import jwt
import pytest
from fastapi.testclient import TestClient
from sqlmodel import Session, select

from stride_api import routers  # noqa: F401
from stride_api.config import Settings, settings_from_env
from stride_api.main import create_app
from stride_api.models import Post, User
from stride_api.schemas import UserPublic
from stride_api.streaks import friend_streak, personal_streak, today_in

SECRET = "h" * 48


class Clock:
    def __init__(self, now): self.now = now
    def __call__(self): return self.now


@pytest.fixture()
def clk():
    return Clock(datetime(2026, 3, 2, 3, 0, tzinfo=UTC))  # 21:00 Mar 1 in Chicago


@pytest.fixture()
def app(clk):
    return create_app(Settings(secret_key=SECRET, database_url="sqlite://"), clock=clk)


@pytest.fixture()
def c(app):
    with TestClient(app) as cl:
        yield cl


def reg(c, u, tz="UTC", email=None, pw="password123"):
    return c.post("/auth/register", json={"username": u, "email": email or f"{u}@ex.com", "password": pw, "tz": tz})


def tok(c, ident, pw="password123"):
    r = c.post("/auth/login", data={"username": ident, "password": pw})
    assert r.status_code == 200, r.text
    return {"Authorization": f"Bearer {r.json()['access_token']}"}


def add_posts(app, uid, dates):
    with Session(app.state.engine) as s:
        for d in dates:
            s.add(Post(author_id=uid, text="x", created_at=datetime(d.year, d.month, d.day, 12, tzinfo=UTC), local_date=d))
        s.commit()


# ---- B1 core
def test_missing_or_blank_secret_fails_fast():
    for env in ({}, {"STRIDE_SECRET_KEY": ""}):
        with pytest.raises(RuntimeError):
            settings_from_env(env)
    with pytest.raises(ValueError):
        settings_from_env({"STRIDE_SECRET_KEY": "short"})


@pytest.mark.parametrize("tz", ["Nowhere/Zone", "america/chicago ", "/etc/UTC", "..", "Europe/../UTC"])
def test_bad_tz_rejected_on_register_and_patch(c, tz):
    assert reg(c, "tzbad", tz=tz).status_code == 422
    assert reg(c, "tzok", tz="Asia/Kolkata").status_code == 201
    assert c.patch("/me", headers=tok(c, "tzok"), json={"tz": tz}).status_code == 422


def test_public_schema_has_no_email():
    assert "email" not in UserPublic.model_fields
    assert "password_hash" not in UserPublic.model_fields


def test_health_and_cors_preflight(c):
    assert c.get("/health").json() == {"status": "ok"}
    r = c.options("/me", headers={"Origin": "http://localhost:3000", "Access-Control-Request-Method": "PATCH",
                                  "Access-Control-Request-Headers": "authorization"})
    assert r.status_code == 200 and r.headers["access-control-allow-origin"] == "http://localhost:3000"
    assert "access-control-allow-credentials" not in r.headers


# ---- B2 auth
def test_unknown_user_vs_wrong_password_identical(c):
    assert reg(c, "alice").status_code == 201
    a = c.post("/auth/login", data={"username": "alice", "password": "nopenope1"})
    b = c.post("/auth/login", data={"username": "nobody", "password": "nopenope1"})
    assert a.status_code == b.status_code == 401
    assert a.json() == b.json() and a.headers.get("www-authenticate") == b.headers.get("www-authenticate") == "Bearer"


def test_login_case_and_whitespace_insensitive(c):
    reg(c, "bobby", email="Bobby@Ex.COM")
    assert tok(c, "  BOBBY ") and tok(c, "bobby@ex.com")


def test_expiry_boundary_and_other_key(c, clk):
    reg(c, "carol")
    h = tok(c, "carol")
    clk.now += timedelta(minutes=60) - timedelta(seconds=1)
    assert c.get("/me", headers=h).status_code == 200
    clk.now += timedelta(seconds=1)
    assert c.get("/me", headers=h).status_code == 401
    forged = jwt.encode({"sub": "1", "exp": 4102444800, "typ": "access"}, SECRET[:-1] + "x", algorithm="HS256")
    assert c.get("/me", headers={"Authorization": f"Bearer {forged}"}).status_code == 401


def test_hs512_or_alg_confusion_rejected(c):
    reg(c, "dan")
    t = jwt.encode({"sub": "1", "exp": 4102444800, "typ": "access"}, SECRET, algorithm="HS512")
    assert c.get("/me", headers={"Authorization": f"Bearer {t}"}).status_code == 401


def test_deleted_user_token_rejected(c, app):
    reg(c, "erin")
    h = tok(c, "erin")
    with Session(app.state.engine) as s:
        s.delete(s.exec(select(User)).one()); s.commit()
    assert c.get("/me", headers=h).status_code == 401


def test_me_never_leaks_hash(c):
    reg(c, "fay")
    body = c.get("/me", headers=tok(c, "fay")).json()
    assert body["email"] == "fay@ex.com"
    assert not any("hash" in k or "password" in k for k in body)


def test_duplicate_register_race_returns_409(c, app, monkeypatch):
    """Another sign-up for the same username lands while this one is hashing (argon2 is slow)."""
    import stride_api.routers.auth as auth_mod
    real = auth_mod.hash_password

    def slow_hash(pw):
        with Session(app.state.engine) as s:
            s.add(User(username="racer", email="other@ex.com", display_name="r", password_hash="x",
                       created_at=datetime.now(UTC)))
            s.commit()
        return real(pw)

    monkeypatch.setattr(auth_mod, "hash_password", slow_hash)
    c2 = TestClient(app, raise_server_exceptions=False)
    assert reg(c2, "racer").status_code == 409


# ---- B3 streaks (unit + through /me)
T = date(2026, 6, 15)
D = timedelta(days=1)


def test_personal_streak_rules():
    s = personal_streak([T - D, T - 2 * D, T - 2 * D, T - 4 * D, T - 5 * D, T - 6 * D], T)
    assert (s.current, s.longest, s.alive, s.last_date) == (2, 3, True, T - D)
    dead = personal_streak([T - 2 * D, T - 3 * D], T)
    assert (dead.current, dead.longest, dead.alive) == (0, 2, False)
    fut = personal_streak([T + D, T], T)
    assert (fut.current, fut.last_date) == (1, T)


def test_friend_streak_cross_tz():
    # A in Tokyo already on the 16th, B in Chicago still on the 15th; shared through the 14th.
    a = [T - D, T - 2 * D, T + D]
    b = [T - D, T - 2 * D]
    s = friend_streak(a, b, T + D, T)
    assert s.alive and s.current == 2
    s2 = friend_streak(a, b, T + 2 * D, T + D)
    assert not s2.alive and s2.current == 0 and s2.longest == 2
    assert friend_streak([], b, T, T).last_date is None


def test_me_streak_uses_user_tz(c, app, clk):
    # now = 03:00Z Mar 2 -> Chicago is still Mar 1.
    reg(c, "chi", tz="America/Chicago")
    reg(c, "utcu", tz="UTC")
    with Session(app.state.engine) as s:
        ids = {u.username: u.id for u in s.exec(select(User)).all()}
    days = [date(2026, 2, 27), date(2026, 2, 28)]
    add_posts(app, ids["chi"], days)
    add_posts(app, ids["utcu"], days)
    assert c.get("/me", headers=tok(c, "chi")).json()["streak"]["alive"] is True
    u = c.get("/me", headers=tok(c, "utcu")).json()["streak"]
    # Same dates, but in UTC it is already Mar 2, so Feb 28 is two days back: dead.
    assert u["alive"] is False and u["current"] == 0 and u["longest"] == 2


def test_deleting_post_recomputes(c, app):
    reg(c, "gil", tz="America/Chicago")
    with Session(app.state.engine) as s:
        uid = s.exec(select(User)).one().id
    add_posts(app, uid, [date(2026, 2, 28), date(2026, 3, 1)])
    h = tok(c, "gil")
    assert c.get("/me", headers=h).json()["streak"]["current"] == 2
    with Session(app.state.engine) as s:
        s.delete(s.exec(select(Post).where(Post.local_date == date(2026, 3, 1))).one()); s.commit()
    st = c.get("/me", headers=h).json()["streak"]
    assert st["current"] == 1 and st["last_date"] == "2026-02-28"


def test_today_in_rejects_naive():
    with pytest.raises(ValueError):
        today_in("UTC", datetime(2026, 1, 1))
