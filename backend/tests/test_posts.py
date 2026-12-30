"""B5: creating and deleting posts, local dates, streaks, cheers."""

from datetime import UTC, datetime

import pytest
from sqlmodel import Session, select

from conftest import auth_headers, login
from stride_api.models import Cheer, Post


def relogin(client, username: str) -> dict[str, str]:
    return auth_headers(login(client, username))


def befriend(client, a_headers, a_name, b_headers, b_name):
    assert client.post("/friends/requests", json={"username": b_name}, headers=a_headers).status_code == 201
    assert client.post(f"/friends/requests/{a_name}/accept", headers=b_headers).status_code == 200


def post(client, headers, text="did a thing"):
    r = client.post("/posts", json={"text": text}, headers=headers)
    assert r.status_code == 201, r.text
    return r.json()


@pytest.mark.parametrize("method,path", [
    ("post", "/posts"),
    ("delete", "/posts/1"),
    ("post", "/posts/1/cheer"),
    ("delete", "/posts/1/cheer"),
    ("get", "/feed"),
    ("get", "/users/someone/posts"),
])
def test_post_routes_need_auth(client, method, path):
    kwargs = {"json": {"text": "hi"}} if method == "post" else {}
    assert getattr(client, method)(path, **kwargs).status_code == 401


# ---------- create ----------

def test_create_post_shape(client, make_user):
    me_user, me = make_user("poster")
    r = client.post("/posts", json={"text": "  ran 5k  "}, headers=me)
    assert r.status_code == 201
    body = r.json()
    assert body["text"] == "ran 5k"
    assert body["author"] == {"id": me_user["id"], "username": "poster", "display_name": "poster"}
    assert body["created_at"] == "2026-06-15T17:00:00Z"
    assert body["local_date"] == "2026-06-15"
    assert body["cheer_count"] == 0 and body["cheered_by_me"] is False
    assert isinstance(body["id"], int)


@pytest.mark.parametrize("text", ["", "   ", "\n\t ", "x" * 281])
def test_post_text_invalid(client, make_user, text):
    _, me = make_user("poster")
    assert client.post("/posts", json={"text": text}, headers=me).status_code == 422


@pytest.mark.parametrize("payload", [{}, {"text": None}, {"text": 5}])
def test_post_body_invalid(client, make_user, payload):
    _, me = make_user("poster")
    assert client.post("/posts", json=payload, headers=me).status_code == 422


def test_post_text_280_ok_and_strip_before_length(client, make_user):
    _, me = make_user("poster")
    assert post(client, me, "x" * 280)["text"] == "x" * 280
    assert post(client, me, "  " + "y" * 280 + "  ")["text"] == "y" * 280
    assert post(client, me, "a")["text"] == "a"


@pytest.mark.parametrize("tz,expected", [
    ("America/Chicago", "2026-06-14"),
    ("UTC", "2026-06-15"),
    ("Asia/Tokyo", "2026-06-15"),
])
def test_local_date_uses_author_tz(client, make_user, clock, tz, expected):
    clock.set(datetime(2026, 6, 15, 3, 0, tzinfo=UTC))
    _, me = make_user("poster", tz=tz)
    body = post(client, me)
    assert body["local_date"] == expected
    assert body["created_at"] == "2026-06-15T03:00:00Z"


def test_local_date_is_fixed_at_creation(client, make_user, clock):
    clock.set(datetime(2026, 6, 15, 3, 0, tzinfo=UTC))
    _, me = make_user("poster", tz="America/Chicago")
    created = post(client, me)
    assert client.patch("/me", json={"tz": "Asia/Tokyo"}, headers=me).status_code == 200
    items = client.get("/feed", headers=me).json()["items"]
    assert items[0]["id"] == created["id"] and items[0]["local_date"] == "2026-06-14"


def test_streak_increments_across_days(client, make_user, clock):
    _, me = make_user("streaker", tz="America/Chicago")
    post(client, me)
    assert client.get("/me", headers=me).json()["streak"]["current"] == 1
    post(client, me)  # same day: still 1
    assert client.get("/me", headers=me).json()["streak"]["current"] == 1
    clock.advance(days=1)
    me = relogin(client, "streaker")
    post(client, me)
    clock.advance(days=1)
    me = relogin(client, "streaker")
    post(client, me)
    streak = client.get("/me", headers=me).json()["streak"]
    assert streak == {"current": 3, "longest": 3, "alive": True, "last_date": "2026-06-17"}
    clock.advance(days=2)
    me = relogin(client, "streaker")
    streak = client.get("/me", headers=me).json()["streak"]
    assert streak["current"] == 0 and streak["alive"] is False and streak["longest"] == 3


# ---------- delete ----------

def test_delete_own_post(client, make_user):
    _, me = make_user("poster")
    p = post(client, me)
    assert client.delete(f"/posts/{p['id']}", headers=me).status_code == 204
    assert client.get("/feed", headers=me).json()["items"] == []
    assert client.delete(f"/posts/{p['id']}", headers=me).status_code == 404


def test_delete_others_post_is_404_even_for_friend(client, make_user):
    _, a = make_user("aaa")
    _, b = make_user("bbb")
    _, c = make_user("ccc")
    befriend(client, a, "aaa", b, "bbb")
    p = post(client, a)
    assert client.delete(f"/posts/{p['id']}", headers=b).status_code == 404
    assert client.delete(f"/posts/{p['id']}", headers=c).status_code == 404
    assert client.delete("/posts/999999", headers=c).status_code == 404
    assert [i["id"] for i in client.get("/feed", headers=a).json()["items"]] == [p["id"]]


def test_delete_removes_cheers(client, make_user, app):
    _, a = make_user("aaa")
    _, b = make_user("bbb")
    befriend(client, a, "aaa", b, "bbb")
    p = post(client, a)
    keep = post(client, a, "keep me")
    assert client.post(f"/posts/{p['id']}/cheer", headers=b).status_code == 200
    assert client.post(f"/posts/{keep['id']}/cheer", headers=b).status_code == 200
    assert client.delete(f"/posts/{p['id']}", headers=a).status_code == 204
    with Session(app.state.engine) as s:
        cheers = s.exec(select(Cheer)).all()
        assert s.get(Post, p["id"]) is None
    assert [c.post_id for c in cheers] == [keep["id"]]


def test_delete_recomputes_streak(client, make_user, clock):
    _, me = make_user("streaker")
    post(client, me)
    clock.advance(days=1)
    me = relogin(client, "streaker")
    today = post(client, me)
    assert client.get("/me", headers=me).json()["streak"]["current"] == 2
    assert client.delete(f"/posts/{today['id']}", headers=me).status_code == 204
    streak = client.get("/me", headers=me).json()["streak"]
    # yesterday's post alone keeps a 1-day streak alive
    assert streak == {"current": 1, "longest": 1, "alive": True, "last_date": "2026-06-15"}


# ---------- cheers ----------

def test_cheer_idempotent_and_counts(client, make_user):
    _, a = make_user("aaa")
    _, b = make_user("bbb")
    _, c = make_user("ccc")
    befriend(client, a, "aaa", b, "bbb")
    befriend(client, a, "aaa", c, "ccc")
    p = post(client, a)
    r1 = client.post(f"/posts/{p['id']}/cheer", headers=b)
    r2 = client.post(f"/posts/{p['id']}/cheer", headers=b)
    assert r1.status_code == r2.status_code == 200
    assert r2.json()["cheer_count"] == 1 and r2.json()["cheered_by_me"] is True
    r3 = client.post(f"/posts/{p['id']}/cheer", headers=c)
    assert r3.json()["cheer_count"] == 2
    # author can cheer their own post
    r4 = client.post(f"/posts/{p['id']}/cheer", headers=a)
    assert r4.json()["cheer_count"] == 3 and r4.json()["cheered_by_me"] is True


def test_uncheer_idempotent(client, make_user):
    _, a = make_user("aaa")
    _, b = make_user("bbb")
    befriend(client, a, "aaa", b, "bbb")
    p = post(client, a)
    client.post(f"/posts/{p['id']}/cheer", headers=b)
    r1 = client.delete(f"/posts/{p['id']}/cheer", headers=b)
    r2 = client.delete(f"/posts/{p['id']}/cheer", headers=b)
    assert r1.status_code == r2.status_code == 200
    assert r2.json()["cheer_count"] == 0 and r2.json()["cheered_by_me"] is False
    # uncheer without ever cheering is also fine
    r3 = client.delete(f"/posts/{p['id']}/cheer", headers=a)
    assert r3.status_code == 200 and r3.json()["cheer_count"] == 0


def test_cheered_by_me_per_viewer(client, make_user):
    _, a = make_user("aaa")
    _, b = make_user("bbb")
    _, c = make_user("ccc")
    befriend(client, a, "aaa", b, "bbb")
    befriend(client, a, "aaa", c, "ccc")
    p = post(client, a)
    client.post(f"/posts/{p['id']}/cheer", headers=b)
    views = {
        name: client.get("/users/aaa/posts", headers=h).json()["items"][0]
        for name, h in (("aaa", a), ("bbb", b), ("ccc", c))
    }
    assert {n: v["cheered_by_me"] for n, v in views.items()} == {"aaa": False, "bbb": True, "ccc": False}
    assert {v["cheer_count"] for v in views.values()} == {1}
    feed_b = client.get("/feed", headers=b).json()["items"]
    assert feed_b[0]["cheered_by_me"] is True


def test_cheer_invisible_post_is_404(client, make_user):
    _, a = make_user("aaa")
    _, stranger = make_user("stranger")
    _, pend = make_user("pend")
    client.post("/friends/requests", json={"username": "aaa"}, headers=pend)
    p = post(client, a)
    for h in (stranger, pend):
        assert client.post(f"/posts/{p['id']}/cheer", headers=h).status_code == 404
        assert client.delete(f"/posts/{p['id']}/cheer", headers=h).status_code == 404
    assert client.post("/posts/999999/cheer", headers=a).status_code == 404
    assert client.delete("/posts/999999/cheer", headers=a).status_code == 404
    assert client.post(f"/posts/{p['id']}/cheer", headers=a).json()["cheer_count"] == 1  # nothing leaked in


def test_cheer_after_unfriend_is_404(client, make_user):
    _, a = make_user("aaa")
    _, b = make_user("bbb")
    befriend(client, a, "aaa", b, "bbb")
    p = post(client, a)
    assert client.post(f"/posts/{p['id']}/cheer", headers=b).status_code == 200
    assert client.delete("/friends/aaa", headers=b).status_code == 204
    assert client.post(f"/posts/{p['id']}/cheer", headers=b).status_code == 404


def test_cheer_race_is_idempotent(client, app, make_user, monkeypatch):
    """A cheer that loses a unique-constraint race still returns 200 with one cheer."""
    from datetime import UTC, datetime
    from sqlmodel import Session
    from stride_api.models import Cheer
    from stride_api.routers import posts as posts_router

    author, ha = make_user("racea")
    fan, hf = make_user("racef")
    client.post("/friends/requests", json={"username": "racea"}, headers=hf)
    client.post("/friends/requests/racef/accept", headers=ha)
    pid = client.post("/posts", json={"text": "ran"}, headers=ha).json()["id"]
    real_select = posts_router.select
    calls = {"n": 0}

    def select_then_sneak(*a, **k):
        q = real_select(*a, **k)
        if a and a[0] is Cheer and calls["n"] == 0:
            calls["n"] += 1
            with Session(app.state.engine) as s:
                s.add(Cheer(post_id=pid, user_id=fan["id"], created_at=datetime.now(UTC)))
                s.commit()
            return q.where(Cheer.id == -1)  # this request didn't see the parallel cheer
        return q

    monkeypatch.setattr(posts_router, "select", select_then_sneak)
    r = client.post(f"/posts/{pid}/cheer", headers=hf)
    assert r.status_code == 200
    assert r.json()["cheer_count"] == 1 and r.json()["cheered_by_me"] is True
