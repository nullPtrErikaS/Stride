"""B5: feed and per-user post lists — visibility and keyset paging."""

import base64
import json

import pytest
from sqlalchemy import event

from conftest import auth_headers, login


def befriend(client, a_headers, a_name, b_headers, b_name):
    assert client.post("/friends/requests", json={"username": b_name}, headers=a_headers).status_code == 201
    assert client.post(f"/friends/requests/{a_name}/accept", headers=b_headers).status_code == 200


def post(client, headers, text="did a thing"):
    r = client.post("/posts", json={"text": text}, headers=headers)
    assert r.status_code == 201, r.text
    return r.json()


def all_pages(client, path, headers, limit):
    """Follow next_cursor to the end; returns the list of pages (each a list of ids)."""
    pages, cursor = [], None
    for _ in range(100):
        params = {"limit": limit}
        if cursor:
            params["cursor"] = cursor
        r = client.get(path, params=params, headers=headers)
        assert r.status_code == 200, r.text
        body = r.json()
        pages.append([i["id"] for i in body["items"]])
        cursor = body["next_cursor"]
        if cursor is None:
            return pages
    raise AssertionError("paging never ended")


def b64(raw: bytes) -> str:
    return base64.urlsafe_b64encode(raw).decode().rstrip("=")


# ---------- visibility ----------

def test_empty_feed(client, make_user):
    _, me = make_user("lonely")
    assert client.get("/feed", headers=me).json() == {"items": [], "next_cursor": None}


def test_feed_shows_me_and_friends_only(client, make_user, clock):
    _, me = make_user("me_user")
    _, f = make_user("friend")
    _, s = make_user("stranger")
    _, out = make_user("out_pending")
    _, inc = make_user("in_pending")
    befriend(client, me, "me_user", f, "friend")
    client.post("/friends/requests", json={"username": "out_pending"}, headers=me)
    client.post("/friends/requests", json={"username": "me_user"}, headers=inc)
    mine = post(client, me, "mine")
    clock.advance(minutes=1)
    theirs = post(client, f, "friend's")
    clock.advance(minutes=1)
    for h in (s, out, inc):
        post(client, h, "hidden")
    items = client.get("/feed", headers=me).json()["items"]
    assert [i["id"] for i in items] == [theirs["id"], mine["id"]]
    assert all(i["text"] != "hidden" for i in items)
    # the stranger sees only their own
    assert [i["text"] for i in client.get("/feed", headers=s).json()["items"]] == ["hidden"]


def test_unfriend_removes_posts_from_feed(client, make_user):
    _, a = make_user("aaa")
    _, b = make_user("bbb")
    befriend(client, a, "aaa", b, "bbb")
    pb = post(client, b)
    assert [i["id"] for i in client.get("/feed", headers=a).json()["items"]] == [pb["id"]]
    assert client.delete("/friends/bbb", headers=a).status_code == 204
    assert client.get("/feed", headers=a).json()["items"] == []
    assert client.get("/users/bbb/posts", headers=a).status_code == 404


def test_feed_order_newest_first(client, make_user, clock):
    _, me = make_user("poster")
    ids = []
    for _ in range(4):
        ids.append(post(client, me)["id"])
        clock.advance(seconds=30)
    items = client.get("/feed", headers=me).json()["items"]
    assert [i["id"] for i in items] == list(reversed(ids))
    stamps = [i["created_at"] for i in items]
    assert stamps == sorted(stamps, reverse=True)


# ---------- paging ----------

def test_feed_paging_with_ties_returns_each_post_once(client, make_user, clock):
    _, a = make_user("aaa")
    _, b = make_user("bbb")
    _, c = make_user("ccc")
    befriend(client, a, "aaa", b, "bbb")
    befriend(client, a, "aaa", c, "ccc")
    expected = []
    for step in range(4):
        # several posts from different authors share each timestamp
        for h in (a, b, c, b):
            expected.append(post(client, h)["id"])
        if step % 2 == 0:
            clock.advance(seconds=1)
    for limit in (1, 2, 3, 5, 7, 16, 50):
        pages = all_pages(client, "/feed", a, limit)
        flat = [i for p in pages for i in p]
        assert len(flat) == len(set(flat)) == 16
        assert set(flat) == set(expected)
        assert all(len(p) <= limit for p in pages)
        assert all(len(p) == limit for p in pages[:-1])
    full = client.get("/feed", params={"limit": 50}, headers=a).json()["items"]
    keys = [(i["created_at"], i["id"]) for i in full]
    assert keys == sorted(keys, reverse=True)
    assert [i for p in all_pages(client, "/feed", a, 3) for i in p] == [i["id"] for i in full]


def test_last_page_has_no_cursor_when_exact_multiple(client, make_user):
    _, me = make_user("poster")
    for _ in range(4):
        post(client, me)
    pages = all_pages(client, "/feed", me, 2)
    assert [len(p) for p in pages] == [2, 2]


def test_limit_default_and_bounds(client, make_user):
    _, me = make_user("poster")
    for _ in range(25):
        post(client, me)
    body = client.get("/feed", headers=me).json()
    assert len(body["items"]) == 20 and body["next_cursor"] is not None
    assert len(client.get("/feed", params={"limit": 50}, headers=me).json()["items"]) == 25
    assert len(client.get("/feed", params={"limit": 1}, headers=me).json()["items"]) == 1
    for bad in (0, -1, 51, "x"):
        assert client.get("/feed", params={"limit": bad}, headers=me).status_code == 422
        assert client.get("/users/poster/posts", params={"limit": bad}, headers=me).status_code == 422


@pytest.mark.parametrize("cursor", [
    "!!!not-base64!!!",
    b64(b"not json"),
    b64(json.dumps({"a": 1}).encode()),
    b64(json.dumps(["2026-06-15T17:00:00+00:00"]).encode()),
    b64(json.dumps(["2026-06-15T17:00:00+00:00", 1, 2]).encode()),
    b64(json.dumps(["2026-06-15T17:00:00+00:00", "1"]).encode()),
    b64(json.dumps(["2026-06-15T17:00:00+00:00", True]).encode()),
    b64(json.dumps([123, 1]).encode()),
    b64(json.dumps(["not a date", 1]).encode()),
    b64(json.dumps(["2026-06-15T17:00:00", 1]).encode()),  # naive
    b64(b"\xff\xfe"),
    "a",
])
def test_bad_cursor_is_400(client, make_user, cursor):
    _, me = make_user("poster")
    post(client, me)
    assert client.get("/feed", params={"cursor": cursor}, headers=me).status_code == 400
    assert client.get("/users/poster/posts", params={"cursor": cursor}, headers=me).status_code == 400


def test_cursor_is_opaque_base64url(client, make_user):
    _, me = make_user("poster")
    post(client, me)
    post(client, me)
    cursor = client.get("/feed", params={"limit": 1}, headers=me).json()["next_cursor"]
    assert isinstance(cursor, str) and set(cursor) <= set("ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_")


def test_feed_query_count_does_not_grow_with_posts(client, make_user, app):
    _, a = make_user("aaa")
    _, b = make_user("bbb")
    befriend(client, a, "aaa", b, "bbb")
    statements = []

    def count(*_args, **_kw):
        statements.append(1)

    def queries_for_feed():
        statements.clear()
        event.listen(app.state.engine, "before_cursor_execute", count)
        try:
            assert client.get("/feed", params={"limit": 50}, headers=a).status_code == 200
        finally:
            event.remove(app.state.engine, "before_cursor_execute", count)
        return len(statements)

    p = post(client, b)
    client.post(f"/posts/{p['id']}/cheer", headers=a)
    few = queries_for_feed()
    for _ in range(10):
        q = post(client, b)
        client.post(f"/posts/{q['id']}/cheer", headers=a)
    assert queries_for_feed() == few


# ---------- per-user posts ----------

def test_user_posts_self_and_friend(client, make_user, clock):
    _, a = make_user("aaa")
    _, b = make_user("bbb")
    befriend(client, a, "aaa", b, "bbb")
    pa = post(client, a)
    pb1 = post(client, b)
    clock.advance(seconds=1)
    pb2 = post(client, b)
    assert [i["id"] for i in client.get("/users/aaa/posts", headers=a).json()["items"]] == [pa["id"]]
    items = client.get("/users/BBB/posts", headers=a).json()["items"]
    assert [i["id"] for i in items] == [pb2["id"], pb1["id"]]
    assert all(i["author"]["username"] == "bbb" for i in items)


@pytest.mark.parametrize("pending_dir", ["none", "outgoing", "incoming"])
def test_user_posts_hidden_from_non_friends(client, make_user, pending_dir):
    _, a = make_user("aaa")
    _, b = make_user("bbb")
    if pending_dir == "outgoing":
        client.post("/friends/requests", json={"username": "bbb"}, headers=a)
    elif pending_dir == "incoming":
        client.post("/friends/requests", json={"username": "aaa"}, headers=b)
    post(client, b)
    r = client.get("/users/bbb/posts", headers=a)
    assert r.status_code == 404
    assert "items" not in r.json()
    assert client.get("/feed", headers=a).json()["items"] == []


def test_user_posts_unknown_user_is_404(client, make_user):
    _, a = make_user("aaa")
    assert client.get("/users/ghost/posts", headers=a).status_code == 404


def test_user_posts_paging_with_ties(client, make_user, clock):
    _, a = make_user("aaa")
    _, b = make_user("bbb")
    befriend(client, a, "aaa", b, "bbb")
    ids = [post(client, b)["id"] for _ in range(5)]
    clock.advance(seconds=1)
    ids += [post(client, b)["id"] for _ in range(4)]
    post(client, a)  # not in bbb's list
    pages = all_pages(client, "/users/bbb/posts", a, 2)
    flat = [i for p in pages for i in p]
    assert sorted(flat) == sorted(ids) and len(flat) == 9
    assert flat == sorted(ids[5:], reverse=True) + sorted(ids[:5], reverse=True)


def test_token_from_relogin_still_sees_feed(client, make_user, clock):
    """Feed works for a user whose session is fresh after the clock moves a day."""
    _, a = make_user("aaa")
    p = post(client, a)
    clock.advance(days=1)
    a = auth_headers(login(client, "aaa"))
    assert [i["id"] for i in client.get("/feed", headers=a).json()["items"]] == [p["id"]]


import base64 as _b64
import json as _json

import pytest as _pytest


@_pytest.mark.parametrize("payload", [
    ["0001-01-01T00:00:00+14:00", 1],
    ["9999-12-31T23:59:59-14:00", 1],
    ["2026-06-15T17:00:00+00:00", 10**30],
    ["2026-06-15T17:00:00+00:00", 0],
    ["2026-06-15T17:00:00+00:00", -5],
    ["2026-06-15T17:00:00", 1],
])
def test_tampered_cursor_is_400(client, make_user, payload):
    _, h = make_user("tamper")
    cur = _b64.urlsafe_b64encode(_json.dumps(payload).encode()).decode().rstrip("=")
    r = client.get("/feed", params={"cursor": cur}, headers=h)
    assert r.status_code == 400
