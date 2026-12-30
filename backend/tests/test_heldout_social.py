"""Held-out reviewer tests for Stride B4 (friends) and B5 (posts, feed, cheers). Self-contained (no repo conftest)."""
from __future__ import annotations

import base64
import json
from datetime import UTC, datetime, timedelta

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import event
from sqlmodel import Session, select

from stride_api.config import Settings
from stride_api.main import create_app
from stride_api.models import Cheer, Friendship, Post

SECRET = "s" * 48


class Clock:
    def __init__(self, now): self.now = now
    def __call__(self): return self.now


@pytest.fixture()
def clk():
    return Clock(datetime(2026, 6, 15, 17, 0, tzinfo=UTC))


@pytest.fixture()
def app(clk):
    return create_app(Settings(secret_key=SECRET, database_url="sqlite://"), clock=clk)


@pytest.fixture()
def c(app):
    with TestClient(app) as cl:
        yield cl


def user(c, u, tz="UTC"):
    r = c.post("/auth/register", json={"username": u, "email": f"{u}@ex.com", "password": "password123", "tz": tz})
    assert r.status_code == 201, r.text
    r = c.post("/auth/login", data={"username": u, "password": "password123"})
    return {"Authorization": f"Bearer {r.json()['access_token']}"}


def befriend(c, ha, hb, a, b):
    assert c.post("/friends/requests", headers=ha, json={"username": b}).status_code == 201
    assert c.post(f"/friends/requests/{a}/accept", headers=hb).status_code == 200


def post(c, h, text="did a thing"):
    r = c.post("/posts", headers=h, json={"text": text})
    assert r.status_code == 201, r.text
    return r.json()["id"]


def all_pages(c, h, path="/feed", limit=3):
    ids, cursor, n = [], None, 0
    while True:
        params = {"limit": limit} | ({"cursor": cursor} if cursor else {})
        r = c.get(path, headers=h, params=params)
        assert r.status_code == 200, r.text
        body = r.json()
        assert len(body["items"]) <= limit
        ids += [p["id"] for p in body["items"]]
        cursor = body["next_cursor"]
        n += 1
        assert n < 100
        if not cursor:
            return ids


@pytest.fixture()
def trio(c):
    return {u: user(c, u) for u in ("alice", "bob", "carl")}


# ---------- privacy ----------

@pytest.mark.parametrize("direction", ["a_to_b", "b_to_a"])
def test_pending_request_grants_nothing(c, trio, direction):
    a, b = trio["alice"], trio["bob"]
    pid = post(c, b, "bob secret")
    src, dst = (a, "bob") if direction == "a_to_b" else (b, "alice")
    assert c.post("/friends/requests", headers=src, json={"username": dst}).status_code == 201
    assert c.get("/feed", headers=a).json()["items"] == []
    assert c.get("/users/bob/posts", headers=a).status_code == 404
    assert c.post(f"/posts/{pid}/cheer", headers=a).status_code == 404
    assert c.delete(f"/posts/{pid}/cheer", headers=a).status_code == 404
    prof = c.get("/users/bob", headers=a).json()
    assert prof["friend_streak"] is None
    assert "email" not in json.dumps(prof) and "bob@ex.com" not in json.dumps(prof)


def test_unfriend_removes_visibility_both_ways(c, trio):
    a, b = trio["alice"], trio["bob"]
    befriend(c, a, b, "alice", "bob")
    pa, pb = post(c, a), post(c, b)
    assert {p["id"] for p in c.get("/feed", headers=a).json()["items"]} == {pa, pb}
    assert c.post(f"/posts/{pb}/cheer", headers=a).status_code == 200
    assert c.delete("/friends/alice", headers=b).status_code == 204  # either side may unfriend
    for h, mine, theirs, other in ((a, pa, pb, "bob"), (b, pb, pa, "alice")):
        assert [p["id"] for p in c.get("/feed", headers=h).json()["items"]] == [mine]
        assert c.get(f"/users/{other}/posts", headers=h).status_code == 404
        assert c.post(f"/posts/{theirs}/cheer", headers=h).status_code == 404
    assert c.get("/friends", headers=a).json() == []
    assert c.get("/users/bob", headers=a).json()["relationship"] == "none"


def test_friend_of_friend_not_visible(c, trio):
    a, b, k = trio["alice"], trio["bob"], trio["carl"]
    befriend(c, a, b, "alice", "bob")
    befriend(c, b, k, "bob", "carl")
    pk = post(c, k)
    assert c.get("/feed", headers=a).json()["items"] == []
    assert c.post(f"/posts/{pk}/cheer", headers=a).status_code == 404
    assert pk in [p["id"] for p in c.get("/feed", headers=b).json()["items"]]


def test_search_never_leaks_email_and_doesnt_match_on_email(c, trio):
    r = c.get("/users/search", headers=trio["alice"], params={"q": "b"})
    assert r.status_code == 200
    assert "@" not in r.text and "email" not in r.text
    assert [u["username"] for u in r.json()] == ["bob"]
    assert c.get("/users/search", headers=trio["alice"], params={"q": "ex.com"}).json() == []
    assert c.get("/users/search", headers=trio["alice"], params={"q": "%"}).json() == []
    assert c.get("/users/search", headers=trio["alice"], params={"q": "_"}).json() == []
    assert c.get("/users/search", params={"q": "b"}).status_code == 401


# ---------- authorization ----------

def test_only_parties_can_act_on_requests(c, trio):
    a, b, k = trio["alice"], trio["bob"], trio["carl"]
    assert c.post("/friends/requests", headers=a, json={"username": "bob"}).status_code == 201
    # third party
    assert c.post("/friends/requests/alice/accept", headers=k).status_code == 404
    assert c.post("/friends/requests/alice/decline", headers=k).status_code == 404
    assert c.delete("/friends/requests/bob", headers=k).status_code == 404
    # requester can't accept/decline own request; recipient can't cancel it
    assert c.post("/friends/requests/bob/accept", headers=a).status_code == 404
    assert c.post("/friends/requests/bob/decline", headers=a).status_code == 404
    assert c.delete("/friends/requests/alice", headers=b).status_code == 404
    # can't unfriend while only pending
    assert c.delete("/friends/bob", headers=a).status_code == 404
    assert c.delete("/friends/alice", headers=b).status_code == 404
    assert c.get("/users/bob", headers=a).json()["relationship"] == "outgoing"
    assert c.get("/users/alice", headers=b).json()["relationship"] == "incoming"
    # cancel works for the requester; then nothing left to accept
    assert c.delete("/friends/requests/bob", headers=a).status_code == 204
    assert c.post("/friends/requests/alice/accept", headers=b).status_code == 404


def test_reverse_pending_auto_accepts_and_duplicates_conflict(c, trio):
    a, b = trio["alice"], trio["bob"]
    assert c.post("/friends/requests", headers=a, json={"username": "bob"}).status_code == 201
    assert c.post("/friends/requests", headers=a, json={"username": "BOB"}).status_code == 409
    r = c.post("/friends/requests", headers=b, json={"username": "alice"})
    assert r.status_code == 200 and r.json()["status"] == "accepted"
    assert c.post("/friends/requests", headers=a, json={"username": "bob"}).status_code == 409
    assert c.post("/friends/requests", headers=a, json={"username": "alice"}).status_code == 400
    assert c.post("/friends/requests", headers=a, json={"username": "nobody"}).status_code == 404


def test_decline_then_rerequest_and_unfriend_then_rerequest(c, trio):
    a, b = trio["alice"], trio["bob"]
    c.post("/friends/requests", headers=a, json={"username": "bob"})
    assert c.post("/friends/requests/alice/decline", headers=b).status_code == 204
    assert c.post("/friends/requests", headers=a, json={"username": "bob"}).status_code == 201
    assert c.post("/friends/requests/alice/accept", headers=b).status_code == 200
    assert c.delete("/friends/bob", headers=a).status_code == 204
    assert c.post("/friends/requests", headers=b, json={"username": "alice"}).status_code == 201


def test_cannot_delete_others_post_even_friends(c, trio, app):
    a, b = trio["alice"], trio["bob"]
    befriend(c, a, b, "alice", "bob")
    pb = post(c, b)
    assert c.delete(f"/posts/{pb}", headers=a).status_code == 404
    assert c.delete("/posts/999999", headers=a).status_code == 404
    assert c.post(f"/posts/{pb}/cheer", headers=a).json()["cheer_count"] == 1
    assert c.delete(f"/posts/{pb}", headers=b).status_code == 204  # cheers don't block delete (FKs on)
    with Session(app.state.engine) as s:
        assert s.exec(select(Post)).all() == [] and s.exec(select(Cheer)).all() == []
    assert c.post(f"/posts/{pb}/cheer", headers=a).status_code == 404


def test_cheer_idempotent_and_uncheer(c, trio):
    a, b = trio["alice"], trio["bob"]
    befriend(c, a, b, "alice", "bob")
    pb = post(c, b)
    for _ in range(3):
        body = c.post(f"/posts/{pb}/cheer", headers=a).json()
    assert body["cheer_count"] == 1 and body["cheered_by_me"] is True
    own = c.post(f"/posts/{pb}/cheer", headers=b).json()
    assert own["cheer_count"] == 2
    body = c.delete(f"/posts/{pb}/cheer", headers=a).json()
    assert body["cheer_count"] == 1 and body["cheered_by_me"] is False
    assert c.delete(f"/posts/{pb}/cheer", headers=a).status_code == 200  # idempotent


# ---------- validation ----------

@pytest.mark.parametrize("text,code", [("   ", 422), ("", 422), ("x" * 281, 422), ("x" * 280, 201), ("  hi  ", 201)])
def test_post_text_validation(c, trio, text, code):
    r = c.post("/posts", headers=trio["alice"], json={"text": text})
    assert r.status_code == code
    if code == 201:
        assert r.json()["text"] == text.strip()


@pytest.mark.parametrize("limit", [0, -1, 51, "abc"])
def test_bad_limit_422(c, trio, limit):
    assert c.get("/feed", headers=trio["alice"], params={"limit": limit}).status_code == 422


def _b64(obj) -> str:
    raw = obj if isinstance(obj, bytes) else json.dumps(obj).encode()
    return base64.urlsafe_b64encode(raw).decode().rstrip("=")


@pytest.mark.parametrize("cursor", [
    "!!!", "a", _b64(b"\xff\xfe"), _b64({"a": 1}), _b64([1, 2]), _b64(["2026-06-15T17:00:00", 5]),
    _b64(["2026-06-15T17:00:00+00:00", True]), _b64(["2026-06-15T17:00:00+00:00", 1, 2]), _b64(["nope", 3]),
    _b64(["2026-06-15T17:00:00+00:00", "3"]), _b64(None), _b64(["2026-06-15T17:00:00+00:00", 10**30]), _b64(["2026-06-15T17:00:00+00:00", -10**30]),
    _b64(["0001-01-01T00:00:00+14:00", 1]), _b64(["9999-12-31T23:59:59-14:00", 1]),
])
def test_tampered_cursor_400_never_500(c, trio, cursor):
    post(c, trio["alice"])
    r = c.get("/feed", headers=trio["alice"], params={"cursor": cursor})
    assert r.status_code in (400, 200), r.text  # never 500
    if cursor in ("!!!", "a"):
        assert r.status_code == 400


def test_offset_cursor_from_other_zone_equivalent(c, trio, clk):
    h = trio["alice"]
    ids = []
    for i in range(3):
        ids.append(post(c, h))
        clk.now += timedelta(seconds=1)
    # cursor pointing at the middle post, written with a +05:30 offset
    mid_at = datetime(2026, 6, 15, 17, 0, 1, tzinfo=UTC).astimezone(
        __import__("zoneinfo").ZoneInfo("Asia/Kolkata"))
    r = c.get("/feed", headers=h, params={"cursor": _b64([mid_at.isoformat(), ids[1]])})
    assert [p["id"] for p in r.json()["items"]] == [ids[0]]


# ---------- keyset paging ----------

def test_ties_every_post_exactly_once_in_order(c, trio, clk):
    a, b, k = trio["alice"], trio["bob"], trio["carl"]
    befriend(c, a, b, "alice", "bob")
    befriend(c, a, k, "alice", "carl")
    made = []
    for i in range(4):  # 4 timestamps x 3 authors, all tied within a timestamp
        for h in (a, b, k):
            made.append((clk.now, post(c, h)))
        clk.now += timedelta(microseconds=1)
    for limit in (1, 2, 3, 5, 12, 50):
        got = all_pages(c, a, limit=limit)
        assert got == [pid for _, pid in sorted(made, key=lambda t: (t[0], t[1]), reverse=True)]


def test_stable_when_posts_arrive_mid_paging(c, trio, clk):
    a, b = trio["alice"], trio["bob"]
    befriend(c, a, b, "alice", "bob")
    old = []
    for _ in range(7):
        old.append(post(c, b))
        clk.now += timedelta(seconds=1)
    r = c.get("/feed", headers=a, params={"limit": 3}).json()
    seen = [p["id"] for p in r["items"]]
    cursor = r["next_cursor"]
    post(c, b, "new one")  # newer, same author
    post(c, a, "mine too")
    while cursor:
        r = c.get("/feed", headers=a, params={"limit": 3, "cursor": cursor}).json()
        seen += [p["id"] for p in r["items"]]
        cursor = r["next_cursor"]
    assert seen == list(reversed(old))


def test_deleted_cursor_post_still_pages(c, trio, clk):
    h = trio["alice"]
    ids = []
    for _ in range(5):
        ids.append(post(c, h))
        clk.now += timedelta(seconds=1)
    r = c.get("/feed", headers=h, params={"limit": 2}).json()
    assert c.delete(f"/posts/{ids[3]}", headers=h).status_code == 204  # the cursor row
    r2 = c.get("/feed", headers=h, params={"limit": 2, "cursor": r["next_cursor"]}).json()
    assert [p["id"] for p in r2["items"]] == [ids[2], ids[1]]


def test_exact_page_boundary_has_no_next(c, trio):
    h = trio["alice"]
    for _ in range(4):
        post(c, h)
    r = c.get("/feed", headers=h, params={"limit": 4}).json()
    assert len(r["items"]) == 4 and r["next_cursor"] is None


def test_user_posts_paging_and_self(c, trio, clk):
    h = trio["alice"]
    ids = []
    for _ in range(5):
        ids.append(post(c, h))
    assert all_pages(c, h, path="/users/alice/posts", limit=2) == sorted(ids, reverse=True)
    assert c.get("/users/ALICE/posts", headers=h).status_code == 200
    assert c.get("/users/ghost/posts", headers=h).status_code == 404


# ---------- efficiency ----------

def test_feed_query_count_bounded(c, app, clk):
    me = user(c, "hub")
    for i in range(8):
        name = f"fri{i}"
        h = user(c, name)
        befriend(c, me, h, "hub", name)
        for _ in range(3):
            pid = post(c, h)
            c.post(f"/posts/{pid}/cheer", headers=me)
            clk.now += timedelta(seconds=1)
    counts = {}

    def count(*_a, **_k):
        counts["n"] = counts.get("n", 0) + 1

    event.listen(app.state.engine, "before_cursor_execute", count)
    try:
        r = c.get("/feed", headers=me, params={"limit": 20})
        n_feed = counts.pop("n", 0)
        c.get("/friends", headers=me)
        n_friends = counts.pop("n", 0)
    finally:
        event.remove(app.state.engine, "before_cursor_execute", count)
    assert len(r.json()["items"]) == 20
    assert n_feed <= 8, n_feed
    assert n_friends <= 8, n_friends


# ---------- race ----------

def test_crossed_requests_both_rows_impossible(c, trio, app):
    """Unique pair constraint: a second row for the same pair in either direction is rejected by the DB."""
    from sqlalchemy.exc import IntegrityError
    with Session(app.state.engine) as s:
        s.add(Friendship(user_low=1, user_high=2, requester_id=1, status="pending", created_at=datetime.now(UTC)))
        s.commit()
        s.add(Friendship(user_low=1, user_high=2, requester_id=2, status="pending", created_at=datetime.now(UTC)))
        with pytest.raises(IntegrityError):
            s.commit()


def test_send_request_integrity_error_maps_to_409(c, trio, monkeypatch):
    import stride_api.routers.friends as fr
    monkeypatch.setattr(fr, "friendship_between", lambda *a, **k: None)
    a, b = trio["alice"], trio["bob"]
    assert c.post("/friends/requests", headers=a, json={"username": "bob"}).status_code == 201
    assert c.post("/friends/requests", headers=b, json={"username": "alice"}).status_code == 409
