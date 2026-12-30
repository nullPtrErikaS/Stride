from datetime import UTC, datetime

import jwt
import pytest

from conftest import TEST_SECRET, auth_headers, login, register


def test_register_returns_me_without_password(client):
    body = register(client, "Erika_1", tz="America/Chicago")
    assert body["username"] == "erika_1"  # lowercased
    assert body["email"] == "erika_1@example.com"
    assert body["display_name"] == "erika_1"
    assert body["tz"] == "America/Chicago"
    assert body["streak"] == {"current": 0, "longest": 0, "alive": False, "last_date": None}
    assert "password" not in body and "password_hash" not in body
    assert body["created_at"].endswith(("Z", "+00:00"))


@pytest.mark.parametrize("payload", [
    {"username": "ab", "email": "a@example.com", "password": "password123"},
    {"username": "has space", "email": "a@example.com", "password": "password123"},
    {"username": "a" * 21, "email": "a@example.com", "password": "password123"},
    {"username": "okname", "email": "not-an-email", "password": "password123"},
    {"username": "okname", "email": "a@example.com", "password": "short"},
    {"username": "okname", "email": "a@example.com", "password": "x" * 129},
    {"username": "okname", "email": "a@example.com", "password": "password123", "tz": "Nowhere/City"},
    {"username": "okname", "email": "a@example.com", "password": "password123", "display_name": "   "},
])
def test_register_validation(client, payload):
    assert client.post("/auth/register", json=payload).status_code == 422


def test_duplicate_username_and_email(client):
    register(client, "dupe")
    r1 = client.post("/auth/register", json={"username": "DUPE", "email": "other@example.com", "password": "password123"})
    r2 = client.post("/auth/register", json={"username": "other", "email": "DUPE@example.com", "password": "password123"})
    assert r1.status_code == 409 and r2.status_code == 409
    assert r1.json()["detail"] == r2.json()["detail"]


def test_password_is_hashed(client, app):
    from sqlmodel import Session, select
    from stride_api.models import User

    register(client, "hashme", password="password123")
    with Session(app.state.engine) as s:
        user = s.exec(select(User)).one()
    assert user.password_hash != "password123"
    assert user.password_hash.startswith("$argon2")


def test_login_by_username_or_email(client):
    register(client, "loginer")
    assert login(client, "loginer")
    assert login(client, "LOGINER@example.com")


def test_login_token_claims(client, clock):
    register(client, "claims")
    r = client.post("/auth/login", data={"username": "claims", "password": "password123"})
    body = r.json()
    assert body["token_type"] == "bearer" and body["expires_in"] == 3600
    payload = jwt.decode(body["access_token"], TEST_SECRET, algorithms=["HS256"], options={"verify_exp": False})
    assert payload["exp"] - payload["iat"] == 3600
    assert payload["iat"] == int(clock().timestamp())


def test_wrong_password_and_unknown_user_same_error(client):
    register(client, "victim")
    bad_pw = client.post("/auth/login", data={"username": "victim", "password": "wrongpass1"})
    no_user = client.post("/auth/login", data={"username": "ghost", "password": "wrongpass1"})
    assert bad_pw.status_code == no_user.status_code == 401
    assert bad_pw.json() == no_user.json()


def test_login_requires_form_not_json(client):
    register(client, "formonly")
    assert client.post("/auth/login", json={"username": "formonly", "password": "password123"}).status_code == 422


def test_me_requires_token(client):
    assert client.get("/me").status_code == 401


def test_me_with_token(client, make_user):
    _, h = make_user("meuser")
    r = client.get("/me", headers=h)
    assert r.status_code == 200 and r.json()["username"] == "meuser"


@pytest.mark.parametrize("token", ["garbage", "a.b.c", ""])
def test_bad_tokens_rejected(client, token):
    assert client.get("/me", headers=auth_headers(token)).status_code == 401


def test_token_signed_with_other_key_rejected(client, make_user):
    user, _ = make_user("forged")
    forged = jwt.encode({"sub": str(user["id"]), "exp": 4102444800, "typ": "access"}, "z" * 40, algorithm="HS256")
    assert client.get("/me", headers=auth_headers(forged)).status_code == 401


def test_alg_none_rejected(client, make_user):
    user, _ = make_user("algnone")
    unsigned = jwt.encode({"sub": str(user["id"]), "exp": 4102444800, "typ": "access"}, key=None, algorithm="none")
    assert client.get("/me", headers=auth_headers(unsigned)).status_code == 401


def test_token_wrong_type_or_subject(client, make_user):
    user, _ = make_user("wrongtyp")
    t1 = jwt.encode({"sub": str(user["id"]), "exp": 4102444800, "typ": "refresh"}, TEST_SECRET, algorithm="HS256")
    t2 = jwt.encode({"sub": "abc", "exp": 4102444800, "typ": "access"}, TEST_SECRET, algorithm="HS256")
    t3 = jwt.encode({"sub": "99999", "exp": 4102444800, "typ": "access"}, TEST_SECRET, algorithm="HS256")
    t4 = jwt.encode({"exp": 4102444800, "typ": "access"}, TEST_SECRET, algorithm="HS256")
    for t in (t1, t2, t3, t4):
        assert client.get("/me", headers=auth_headers(t)).status_code == 401


def test_token_expires(client, make_user, clock):
    _, h = make_user("expiry")
    clock.advance(minutes=59, seconds=59)
    assert client.get("/me", headers=h).status_code == 200
    clock.advance(seconds=1)
    assert client.get("/me", headers=h).status_code == 401


def test_patch_me(client, make_user):
    _, h = make_user("patcher")
    r = client.patch("/me", headers=h, json={"display_name": "  Erika  ", "tz": "Asia/Tokyo"})
    assert r.status_code == 200
    assert r.json()["display_name"] == "Erika" and r.json()["tz"] == "Asia/Tokyo"
    assert client.patch("/me", headers=h, json={"tz": "Bad/Zone"}).status_code == 422
    r2 = client.patch("/me", headers=h, json={})
    assert r2.json()["display_name"] == "Erika"


def test_patch_me_requires_auth(client):
    assert client.patch("/me", json={"display_name": "x"}).status_code == 401


def test_register_race_returns_409(client, app, monkeypatch):
    """Simulate a second sign-up that passes the pre-check but loses at commit."""
    from sqlmodel import Session
    from stride_api.models import User
    from stride_api.routers import auth as auth_router
    from stride_api.security import hash_password
    from datetime import UTC, datetime

    real_hash = auth_router.hash_password

    def hash_then_sneak_in(pw):
        with Session(app.state.engine) as s:
            s.add(User(username="racer", email="racer@example.com", display_name="r",
                       password_hash=hash_password("x" * 10), tz="UTC", created_at=datetime.now(UTC)))
            s.commit()
        return real_hash(pw)

    monkeypatch.setattr(auth_router, "hash_password", hash_then_sneak_in)
    r = client.post("/auth/register", json={"username": "racer", "email": "racer@example.com", "password": "password123"})
    assert r.status_code == 409
    assert r.json()["detail"] == "Username or email already in use"


def test_token_issued_by_future_clock_accepted(client, make_user, clock):
    from datetime import UTC, datetime
    clock.set(datetime(2031, 1, 1, tzinfo=UTC))
    _, h = make_user("futurist")
    assert client.get("/me", headers=h).status_code == 200
