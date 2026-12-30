"""B8: scripts/seed_demo.py fills a database that the API reads as a believable demo."""

from __future__ import annotations

import importlib.util
import sqlite3
import sys
from datetime import UTC, datetime
from pathlib import Path

import pytest

from conftest import FakeClock, FlushingClient, TEST_SECRET, auth_headers
from stride_api.config import Settings
from stride_api.main import create_app

_SCRIPT = Path(__file__).resolve().parents[1] / "scripts" / "seed_demo.py"
_spec = importlib.util.spec_from_file_location("seed_demo", _SCRIPT)
seed_demo = importlib.util.module_from_spec(_spec)
sys.modules["seed_demo"] = seed_demo  # dataclasses look the module up while the file runs
_spec.loader.exec_module(seed_demo)

FIXED_NOW = datetime(2026, 12, 30, 15, 30, tzinfo=UTC)


def _url(path: Path) -> str:
    return f"sqlite:///{path}"


def _run(db: Path, *args: str, now: datetime | None = None) -> int:
    return seed_demo.main(list(args), env={"STRIDE_DATABASE_URL": _url(db)}, now=now)


def _client(db: Path, now: datetime | None = None) -> FlushingClient:
    settings = Settings(secret_key=TEST_SECRET, database_url=_url(db))
    app = create_app(settings, clock=FakeClock(now)) if now else create_app(settings)
    return FlushingClient(app)


def _login(client, username: str) -> dict[str, str]:
    r = client.post("/auth/login", data={"username": username, "password": seed_demo.DEMO_PASSWORD})
    assert r.status_code == 200, r.text
    return auth_headers(r.json()["access_token"])


def _rows(db: Path, sql: str) -> list[tuple]:
    with sqlite3.connect(db) as conn:
        return conn.execute(sql).fetchall()


def test_seed_with_real_clock(tmp_path, capsys):
    db = tmp_path / "demo.db"
    assert _run(db) == 0
    out = capsys.readouterr().out
    assert out.count(seed_demo.DEMO_PASSWORD) == 1  # printed once
    with _client(db) as client:
        maya = _login(client, "demo_maya")
        me = client.get("/me", headers=maya).json()
        assert me["email"] == "demo_maya@example.com"
        assert me["streak"]["current"] >= 14 and me["streak"]["alive"] is True
        others = client.get("/users/search", params={"q": "demo_"}, headers=maya).json()
        assert len(others) == 5
        friends = client.get("/friends", headers=maya).json()
        assert {f["user"]["username"] for f in friends} == {"demo_theo", "demo_jonas", "demo_lena", "demo_priya"}
        feed = client.get("/feed", params={"limit": 50}, headers=maya).json()
        assert len(feed["items"]) == 50 and feed["next_cursor"] is not None


def test_seed_streaks_friends_posts_and_cheers_via_api(tmp_path):
    db = tmp_path / "demo.db"
    assert _run(db, now=FIXED_NOW) == 0
    assert _rows(db, "select count(*) from user") == [(6,)]
    assert all(email.endswith("@example.com") for (email,) in _rows(db, "select email from user"))
    with _client(db, FIXED_NOW) as client:
        maya = _login(client, "demo_maya")
        assert client.get("/me", headers=maya).json()["streak"]["current"] == 14

        reqs = client.get("/friends/requests", headers=maya).json()
        assert [r["user"]["username"] for r in reqs["incoming"]] == ["demo_omar"]

        def streak(viewer, username):
            return client.get(f"/users/{username}", headers=viewer).json()["streak"]

        theo = streak(maya, "demo_theo")
        assert theo["current"] == 0 and theo["alive"] is False and theo["longest"] >= 9  # broken
        jonas = streak(maya, "demo_jonas")
        assert jonas["current"] == 5 and jonas["alive"] is True  # alive without a post today
        assert streak(maya, "demo_priya")["current"] == 1  # new user
        # strangers see no streak
        assert streak(_login(client, "demo_theo"), "demo_lena") is None

        # maya's feed: every post by her and her friends, each once, with cheers on some
        expected = _rows(db, """
            select count(*) from post p join user u on u.id = p.author_id
            where u.username in ('demo_maya', 'demo_theo', 'demo_jonas', 'demo_lena', 'demo_priya')""")[0][0]
        ids, cheers, cursor = [], 0, None
        while True:
            body = client.get("/feed", params={"limit": 50, **({"cursor": cursor} if cursor else {})}, headers=maya).json()
            ids += [i["id"] for i in body["items"]]
            cheers += sum(i["cheer_count"] for i in body["items"])
            cursor = body["next_cursor"]
            if cursor is None:
                break
        assert len(ids) == len(set(ids)) == expected >= 50
        assert cheers > 0

    # data sanity: nothing in the future, each local_date is the author's calendar day, cheers by friends only
    posts = _rows(db, "select p.created_at, p.local_date, u.tz from post p join user u on u.id = p.author_id")
    for created, local, tz in posts:
        when = datetime.fromisoformat(created).replace(tzinfo=UTC)
        assert when <= FIXED_NOW
        assert seed_demo.local_date_for(tz, when).isoformat() == local
    strangers = _rows(db, """
        select count(*) from cheer c join post p on p.id = c.post_id
        where c.user_id != p.author_id and not exists (
            select 1 from friendship f where f.status = 'accepted'
            and f.user_low = min(c.user_id, p.author_id) and f.user_high = max(c.user_id, p.author_id))""")
    assert strangers == [(0,)]


def test_seed_is_reproducible(tmp_path):
    first, second = tmp_path / "one.db", tmp_path / "two.db"
    assert _run(first, now=FIXED_NOW) == 0
    assert _run(second, now=FIXED_NOW) == 0
    query = "select u.username, p.text, p.local_date, p.created_at from post p join user u on u.id = p.author_id order by p.id"
    assert _rows(first, query) == _rows(second, query)
    assert _rows(first, "select count(*) from cheer") == _rows(second, "select count(*) from cheer")


def test_seed_refuses_existing_users_unless_reset(tmp_path, capsys):
    db = tmp_path / "demo.db"
    assert _run(db, now=FIXED_NOW) == 0
    # someone else's data in the same DB must survive a reset
    with _client(db, FIXED_NOW) as client:
        assert client.post("/auth/register", json={"username": "real_user", "email": "real@example.com",
                                                   "password": "password123"}).status_code == 201
    before = _rows(db, "select count(*) from post")
    capsys.readouterr()
    assert _run(db, now=FIXED_NOW) == 1
    assert "already exist" in capsys.readouterr().err
    assert _rows(db, "select count(*) from post") == before
    assert _run(db, "--reset", now=FIXED_NOW) == 0
    assert _rows(db, "select count(*) from post") == before
    assert _rows(db, "select count(*) from user") == [(7,)]
    assert _rows(db, "select username from user where username = 'real_user'") == [("real_user",)]


@pytest.mark.parametrize("url", ["postgresql://demo@localhost/stride", "mysql+pymysql://x@y/z", "sqlite://"])
def test_seed_refuses_non_sqlite_and_memory_urls(url, capsys):
    assert seed_demo.main([], env={"STRIDE_DATABASE_URL": url}) == 2
    assert "refusing" in capsys.readouterr().err


def test_seed_texts_do_not_repeat_within_ten_days(tmp_path):
    db = tmp_path / "demo.db"
    assert _run(db, now=FIXED_NOW) == 0
    rows = _rows(db, "select u.username, p.text, p.local_date from post p join user u on u.id = p.author_id order by p.created_at")
    seen: dict[tuple[str, str], str] = {}
    for username, text, local in rows:
        day = datetime.fromisoformat(local)
        if (username, text) in seen:
            assert (day - datetime.fromisoformat(seen[(username, text)])).days >= seed_demo.NO_REPEAT_DAYS, (username, text)
        seen[(username, text)] = local
    # every regular demo person says a range of things, not a handful on repeat
    for username in ("demo_maya", "demo_jonas", "demo_theo", "demo_lena", "demo_omar"):
        theirs = [t for u, t, _ in rows if u == username]
        assert len(set(theirs)) >= min(len(theirs), 10)
    # maya's 7th day in a row reads as a milestone
    assert any("One full week" in t for u, t, _ in rows if u == "demo_maya")
