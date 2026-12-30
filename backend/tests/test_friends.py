"""B4: user search, profiles, friend requests and friendships."""

from datetime import UTC, datetime

import pytest
from sqlmodel import Session, select

from conftest import auth_headers, login
from stride_api.models import Friendship


def relogin(client, username: str) -> dict[str, str]:
    """Fresh headers; tokens expire after an hour, so tests that move the clock by days log in again."""
    return auth_headers(login(client, username))


def befriend(client, a_headers, a_name, b_headers, b_name):
    r = client.post("/friends/requests", json={"username": b_name}, headers=a_headers)
    assert r.status_code == 201, r.text
    r = client.post(f"/friends/requests/{a_name}/accept", headers=b_headers)
    assert r.status_code == 200, r.text
    return r.json()


def post(client, headers, text="did a thing"):
    r = client.post("/posts", json={"text": text}, headers=headers)
    assert r.status_code == 201, r.text
    return r.json()


# ---------- auth required ----------

@pytest.mark.parametrize("method,path", [
    ("get", "/users/search?q=a"),
    ("get", "/users/someone"),
    ("post", "/friends/requests"),
    ("post", "/friends/requests/someone/accept"),
    ("post", "/friends/requests/someone/decline"),
    ("delete", "/friends/requests/someone"),
    ("delete", "/friends/someone"),
    ("get", "/friends"),
    ("get", "/friends/requests"),
])
def test_friend_routes_need_auth(client, method, path):
    kwargs = {"json": {"username": "someone"}} if method == "post" else {}
    assert getattr(client, method)(path, **kwargs).status_code == 401


# ---------- search ----------

def test_search_prefix_case_insensitive_excludes_self_no_email(client, make_user):
    _, me = make_user("alice")
    make_user("alfred")
    make_user("bob")
    r = client.post("/auth/register", json={"username": "zed", "email": "zed@example.com", "password": "password123", "display_name": "Alpha Zed"})
    assert r.status_code == 201
    r = client.get("/users/search", params={"q": "AL"}, headers=me)
    assert r.status_code == 200
    items = r.json()
    names = sorted(i["username"] for i in items)
    assert names == ["alfred", "zed"]  # alice (self) excluded; zed matched by display_name
    for item in items:
        assert "email" not in item
        assert set(item) == {"id", "username", "display_name", "relationship"}
        assert item["relationship"] == "none"


def test_search_is_prefix_not_substring(client, make_user):
    _, me = make_user("searcher")
    make_user("xbobx")
    make_user("bobby")
    r = client.get("/users/search", params={"q": "bob"}, headers=me)
    assert [i["username"] for i in r.json()] == ["bobby"]


def test_search_wildcards_are_literal(client, make_user):
    _, me = make_user("searcher")
    make_user("a_b_c")
    make_user("axbxc")
    r = client.get("/users/search", params={"q": "a_"}, headers=me)
    assert [i["username"] for i in r.json()] == ["a_b_c"]
    r = client.get("/users/search", params={"q": "%"}, headers=me)
    assert r.json() == []


def test_search_caps_at_20(client, make_user):
    _, me = make_user("searcher")
    for i in range(23):
        make_user(f"user{i:02d}")
    r = client.get("/users/search", params={"q": "user"}, headers=me)
    assert r.status_code == 200
    assert len(r.json()) == 20


@pytest.mark.parametrize("q", ["", "x" * 21, "   "])
def test_search_q_length(client, make_user, q):
    _, me = make_user("searcher")
    assert client.get("/users/search", params={"q": q}, headers=me).status_code == 422


def test_search_missing_q(client, make_user):
    _, me = make_user("searcher")
    assert client.get("/users/search", headers=me).status_code == 422


def test_search_relationship_values(client, make_user):
    _, me = make_user("me_user")
    _, fh = make_user("pal_friend")
    _, oh = make_user("pal_out")
    _, ih = make_user("pal_in")
    make_user("pal_none")
    befriend(client, me, "me_user", fh, "pal_friend")
    assert client.post("/friends/requests", json={"username": "pal_out"}, headers=me).status_code == 201
    assert client.post("/friends/requests", json={"username": "me_user"}, headers=ih).status_code == 201
    r = client.get("/users/search", params={"q": "pal"}, headers=me)
    rel = {i["username"]: i["relationship"] for i in r.json()}
    assert rel == {"pal_friend": "friends", "pal_out": "outgoing", "pal_in": "incoming", "pal_none": "none"}


# ---------- profile ----------

def test_profile_of_stranger(client, make_user):
    _, me = make_user("viewer")
    make_user("stranger")
    r = client.get("/users/STRANGER", headers=me)
    assert r.status_code == 200
    body = r.json()
    assert body["username"] == "stranger"
    assert body["relationship"] == "none"
    assert body["friend_streak"] is None
    # Strangers don't see streaks: last_date would tell them when this user last posted.
    assert body["streak"] is None
    assert "email" not in body


def test_profile_missing_is_404(client, make_user):
    _, me = make_user("viewer")
    assert client.get("/users/ghost", headers=me).status_code == 404


def test_profile_of_self(client, make_user):
    _, me = make_user("viewer")
    body = client.get("/users/viewer", headers=me).json()
    assert body["relationship"] == "self"
    assert body["friend_streak"] is None
    assert "email" not in body


def test_profile_pending_has_no_friend_streak(client, make_user):
    _, me = make_user("viewer")
    _, other = make_user("other")
    client.post("/friends/requests", json={"username": "other"}, headers=me)
    post(client, me)
    post(client, other)
    assert client.get("/users/other", headers=me).json()["relationship"] == "outgoing"
    body = client.get("/users/viewer", headers=other).json()
    assert body["relationship"] == "incoming"
    assert body["friend_streak"] is None


def test_profile_friend_streak_across_days(client, make_user, clock):
    _, a = make_user("anna", tz="America/Chicago")
    _, b = make_user("ben", tz="Asia/Tokyo")
    befriend(client, a, "anna", b, "ben")
    # 2026-06-15T17:00Z: Chicago 06-15 12:00, Tokyo 06-16 02:00
    post(client, a)
    post(client, b)
    body = client.get("/users/ben", headers=a).json()
    assert body["relationship"] == "friends"
    # anna posted on 06-15, ben on 06-16: no shared day yet
    assert body["friend_streak"]["current"] == 0
    assert body["streak"]["current"] == 1 and body["streak"]["last_date"] == "2026-06-16"

    clock.set(datetime(2026, 6, 16, 17, 0, tzinfo=UTC))  # Chicago 06-16, Tokyo 06-17
    a, b = relogin(client, "anna"), relogin(client, "ben")
    post(client, a)
    post(client, b)
    clock.set(datetime(2026, 6, 17, 17, 0, tzinfo=UTC))  # Chicago 06-17, Tokyo 06-18
    a, b = relogin(client, "anna"), relogin(client, "ben")
    post(client, a)
    post(client, b)
    body = client.get("/users/ben", headers=a).json()
    # shared days: 06-16 and 06-17
    assert body["friend_streak"] == {"current": 2, "longest": 2, "alive": True, "last_date": "2026-06-17"}
    assert body["streak"]["current"] == 3
    # symmetric from the other side
    assert client.get("/users/anna", headers=b).json()["friend_streak"]["current"] == 2


# ---------- requests ----------

def test_send_request_creates_pending(client, make_user, app):
    me_user, me = make_user("sender")
    other_user, _ = make_user("receiver")
    r = client.post("/friends/requests", json={"username": "Receiver"}, headers=me)
    assert r.status_code == 201
    body = r.json()
    assert body["status"] == "pending"
    assert body["user"]["username"] == "receiver"
    assert "email" not in body["user"]
    assert body["created_at"].endswith(("Z", "+00:00"))
    with Session(app.state.engine) as s:
        row = s.exec(select(Friendship)).one()
    assert row.user_low < row.user_high
    assert {row.user_low, row.user_high} == {me_user["id"], other_user["id"]}
    assert row.requester_id == me_user["id"]


def test_request_to_self_is_400(client, make_user):
    _, me = make_user("loner")
    assert client.post("/friends/requests", json={"username": "loner"}, headers=me).status_code == 400


def test_request_to_unknown_is_404(client, make_user):
    _, me = make_user("sender")
    assert client.post("/friends/requests", json={"username": "nobody"}, headers=me).status_code == 404


def test_request_bad_body_is_422(client, make_user):
    _, me = make_user("sender")
    assert client.post("/friends/requests", json={}, headers=me).status_code == 422


def test_duplicate_outgoing_is_409(client, make_user):
    _, me = make_user("sender")
    make_user("receiver")
    assert client.post("/friends/requests", json={"username": "receiver"}, headers=me).status_code == 201
    assert client.post("/friends/requests", json={"username": "receiver"}, headers=me).status_code == 409


def test_request_when_already_friends_is_409(client, make_user):
    _, a = make_user("aaa")
    _, b = make_user("bbb")
    befriend(client, a, "aaa", b, "bbb")
    assert client.post("/friends/requests", json={"username": "bbb"}, headers=a).status_code == 409
    assert client.post("/friends/requests", json={"username": "aaa"}, headers=b).status_code == 409


def test_mutual_request_auto_accepts(client, make_user, app):
    _, a = make_user("aaa")
    _, b = make_user("bbb")
    assert client.post("/friends/requests", json={"username": "aaa"}, headers=b).status_code == 201
    r = client.post("/friends/requests", json={"username": "bbb"}, headers=a)
    assert r.status_code == 200
    assert r.json()["status"] == "accepted"
    with Session(app.state.engine) as s:
        rows = s.exec(select(Friendship)).all()
    assert len(rows) == 1 and rows[0].status == "accepted" and rows[0].responded_at is not None
    assert [f["user"]["username"] for f in client.get("/friends", headers=a).json()] == ["bbb"]


def test_accept_by_addressee(client, make_user):
    _, a = make_user("aaa")
    _, b = make_user("bbb")
    client.post("/friends/requests", json={"username": "bbb"}, headers=a)
    r = client.post("/friends/requests/AAA/accept", headers=b)
    assert r.status_code == 200
    body = r.json()
    assert body["user"]["username"] == "aaa"
    assert body["since"].endswith(("Z", "+00:00"))
    assert body["friend_streak"] == {"current": 0, "longest": 0, "alive": False, "last_date": None}
    assert client.get("/users/aaa", headers=b).json()["relationship"] == "friends"


def test_requester_cannot_accept_own_request(client, make_user):
    _, a = make_user("aaa")
    make_user("bbb")
    client.post("/friends/requests", json={"username": "bbb"}, headers=a)
    assert client.post("/friends/requests/bbb/accept", headers=a).status_code == 404
    assert client.post("/friends/requests/bbb/decline", headers=a).status_code == 404


def test_accept_without_request_is_404(client, make_user):
    _, a = make_user("aaa")
    _, b = make_user("bbb")
    assert client.post("/friends/requests/bbb/accept", headers=a).status_code == 404
    assert client.post("/friends/requests/ghost/accept", headers=a).status_code == 404
    befriend(client, a, "aaa", b, "bbb")
    # already accepted: nothing pending to accept
    assert client.post("/friends/requests/aaa/accept", headers=b).status_code == 404


def test_decline_removes_request(client, make_user):
    _, a = make_user("aaa")
    _, b = make_user("bbb")
    client.post("/friends/requests", json={"username": "bbb"}, headers=a)
    assert client.post("/friends/requests/aaa/decline", headers=b).status_code == 204
    assert client.get("/friends/requests", headers=b).json() == {"incoming": [], "outgoing": []}
    assert client.get("/users/bbb", headers=a).json()["relationship"] == "none"
    # can be re-sent after a decline
    assert client.post("/friends/requests", json={"username": "bbb"}, headers=a).status_code == 201


def test_decline_without_request_is_404(client, make_user):
    _, a = make_user("aaa")
    make_user("bbb")
    assert client.post("/friends/requests/bbb/decline", headers=a).status_code == 404


def test_cancel_outgoing(client, make_user):
    _, a = make_user("aaa")
    _, b = make_user("bbb")
    client.post("/friends/requests", json={"username": "bbb"}, headers=a)
    # addressee can't "cancel" someone else's request
    assert client.delete("/friends/requests/aaa", headers=b).status_code == 404
    assert client.delete("/friends/requests/bbb", headers=a).status_code == 204
    assert client.get("/friends/requests", headers=b).json()["incoming"] == []
    assert client.delete("/friends/requests/bbb", headers=a).status_code == 404
    assert client.delete("/friends/requests/ghost", headers=a).status_code == 404


def test_cancel_does_not_remove_friendship(client, make_user):
    _, a = make_user("aaa")
    _, b = make_user("bbb")
    befriend(client, a, "aaa", b, "bbb")
    assert client.delete("/friends/requests/bbb", headers=a).status_code == 404
    assert len(client.get("/friends", headers=a).json()) == 1


def test_unfriend(client, make_user):
    _, a = make_user("aaa")
    _, b = make_user("bbb")
    befriend(client, a, "aaa", b, "bbb")
    assert client.delete("/friends/BBB", headers=a).status_code == 204
    assert client.get("/friends", headers=a).json() == []
    assert client.get("/friends", headers=b).json() == []
    assert client.delete("/friends/bbb", headers=a).status_code == 404


def test_unfriend_pending_or_unknown_is_404(client, make_user):
    _, a = make_user("aaa")
    make_user("bbb")
    client.post("/friends/requests", json={"username": "bbb"}, headers=a)
    assert client.delete("/friends/bbb", headers=a).status_code == 404
    assert client.delete("/friends/ghost", headers=a).status_code == 404
    # the pending request survives the failed unfriend
    assert len(client.get("/friends/requests", headers=a).json()["outgoing"]) == 1


def test_list_requests(client, make_user, clock):
    _, me = make_user("me_user")
    _, x = make_user("xavier")
    make_user("yara")
    client.post("/friends/requests", json={"username": "me_user"}, headers=x)
    clock.advance(minutes=5)
    client.post("/friends/requests", json={"username": "yara"}, headers=me)
    body = client.get("/friends/requests", headers=me).json()
    assert [r["user"]["username"] for r in body["incoming"]] == ["xavier"]
    assert [r["user"]["username"] for r in body["outgoing"]] == ["yara"]
    assert body["incoming"][0]["created_at"] == "2026-06-15T17:00:00Z"
    assert body["outgoing"][0]["created_at"] == "2026-06-15T17:05:00Z"
    for r in body["incoming"] + body["outgoing"]:
        assert "email" not in r["user"]


def test_list_friends(client, make_user, clock):
    _, me = make_user("me_user")
    _, c = make_user("carl")
    _, b = make_user("beth")
    make_user("pending_pal")
    befriend(client, me, "me_user", c, "carl")
    clock.advance(minutes=1)
    befriend(client, b, "beth", me, "me_user")
    client.post("/friends/requests", json={"username": "pending_pal"}, headers=me)
    post(client, me)
    post(client, b)
    friends = client.get("/friends", headers=me).json()
    assert [f["user"]["username"] for f in friends] == ["beth", "carl"]
    by_name = {f["user"]["username"]: f for f in friends}
    assert by_name["beth"]["friend_streak"]["current"] == 1
    assert by_name["carl"]["friend_streak"]["current"] == 0
    assert by_name["carl"]["since"] == "2026-06-15T17:00:00Z"
    assert by_name["beth"]["since"] == "2026-06-15T17:01:00Z"
    for f in friends:
        assert "email" not in f["user"]


def test_friend_request_race_returns_409(client, app, make_user, monkeypatch):
    from datetime import UTC, datetime
    from sqlmodel import Session
    from stride_api.models import Friendship
    from stride_api.routers import friends as friends_router

    a, ha = make_user("fra")
    b, _ = make_user("frb")

    def sneak(session, x, y):
        with Session(app.state.engine) as s:
            lo, hi = sorted((x, y))
            s.add(Friendship(user_low=lo, user_high=hi, requester_id=x, status="pending", created_at=datetime.now(UTC)))
            s.commit()
        return None  # this request didn't see the parallel one

    monkeypatch.setattr(friends_router, "friendship_between", sneak)
    r = client.post("/friends/requests", json={"username": "frb"}, headers=ha)
    assert r.status_code == 409
    assert r.json()["detail"] == "Request already exists"


def test_accept_after_cancel_race_returns_404(client, app, make_user, monkeypatch):
    from sqlmodel import Session, delete
    from stride_api.models import Friendship
    from stride_api.routers import friends as friends_router

    _, ha = make_user("acca")
    _, hb = make_user("accb")
    client.post("/friends/requests", json={"username": "acca"}, headers=hb)
    real = friends_router._incoming_pending

    def load_then_cancel(session, me, username):
        other, row = real(session, me, username)
        with Session(app.state.engine) as s:
            s.exec(delete(Friendship))
            s.commit()
        return other, row

    monkeypatch.setattr(friends_router, "_incoming_pending", load_then_cancel)
    r = client.post("/friends/requests/accb/accept", headers=ha)
    assert r.status_code == 404
