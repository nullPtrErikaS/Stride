"""Held-out reviewer tests for B6 (/ws live feed). Self-contained: own fixtures, no conftest helpers."""
from __future__ import annotations

import json
import signal
import time
from concurrent.futures import ThreadPoolExecutor
from datetime import UTC, datetime, timedelta

import anyio
import jwt
import pytest
from fastapi.testclient import TestClient
from sqlmodel import create_engine
from starlette.websockets import WebSocketDisconnect

from stride_api.config import Settings
from stride_api.main import create_app

SECRET = "h" * 40


class Clock:
    def __init__(self):
        self.now = datetime(2026, 6, 15, 17, 0, tzinfo=UTC)

    def __call__(self):
        return self.now


@pytest.fixture(autouse=True)
def _alarm():
    def boom(*_):
        raise TimeoutError("hung")
    old = signal.signal(signal.SIGALRM, boom)
    signal.alarm(60)
    yield
    signal.alarm(0)
    signal.signal(signal.SIGALRM, old)


@pytest.fixture()
def clock():
    return Clock()


@pytest.fixture()
def app(clock):
    a = create_app(Settings(secret_key=SECRET, database_url="sqlite://", token_minutes=60), clock=clock)
    a.state.live.auth_timeout = 0.3
    return a


@pytest.fixture()
def client(app):
    with TestClient(app) as c:
        yield c


def mk(client, name):
    r = client.post("/auth/register", json={"username": name, "email": f"{name}@secret.example", "password": "password123", "tz": "UTC"})
    assert r.status_code == 201, r.text
    tok = client.post("/auth/login", data={"username": name, "password": "password123"}).json()["access_token"]
    return r.json(), tok, {"Authorization": f"Bearer {tok}"}


def friends(client, a, b):
    assert client.post("/friends/requests", json={"username": b[0]["username"]}, headers=a[2]).status_code == 201
    assert client.post("/friends/requests", json={"username": a[0]["username"]}, headers=b[2]).status_code == 200


def open_ws(client, tok):
    cm = client.websocket_connect("/ws")
    ws = cm.__enter__()
    ws.send_json({"type": "auth", "token": tok})
    assert ws.receive_json()["type"] == "ready"
    return cm, ws


def quiet(ws):
    ws.send_json({"type": "ping"})
    assert ws.receive_json() == {"type": "pong"}


def closed_with(client, first_text=None, path="/ws", send_bytes=None):
    with client.websocket_connect(path) as ws:
        if first_text is not None:
            ws.send_text(first_text)
        if send_bytes is not None:
            ws.send_bytes(send_bytes)
        with pytest.raises(WebSocketDisconnect) as e:
            ws.receive_json()
    return e.value.code


def registry_empty(client, app):
    live = app.state.live
    for _ in range(300):
        with live._lock:
            if not live._by_user:
                return True
        client.portal.call(anyio.sleep, 0.01)
    return False


# ---------- auth ----------

@pytest.mark.parametrize("text", [
    "{", "null", "[]", '"auth"', '{"type":"AUTH","token":"x"}', '{"type":"auth"}',
    '{"type":"auth","token":123}', '{"type":"auth","token":["a"]}', '{"type":"ping"}',
])
def test_bad_first_messages_close_1008(client, text):
    assert closed_with(client, text) == 1008


def test_binary_first_frame(client):
    _, tok, _ = mk(client, "alice")
    assert closed_with(client, send_bytes=json.dumps({"type": "auth", "token": tok}).encode()) == 1008


def test_query_token_alone_times_out(client):
    _, tok, _ = mk(client, "alice")
    for q in (f"/ws?token={tok}", f"/ws?access_token={tok}"):
        assert closed_with(client, None, path=q) == 1008


@pytest.mark.parametrize("payload_fn", [
    lambda uid, now: {"sub": str(uid), "exp": int(now.timestamp()) + 600},                      # no typ
    lambda uid, now: {"sub": str(uid), "exp": int(now.timestamp()) + 600, "typ": "refresh"},
    lambda uid, now: {"sub": "abc", "exp": int(now.timestamp()) + 600, "typ": "access"},
    lambda uid, now: {"sub": str(uid), "exp": int(now.timestamp()), "typ": "access"},            # exp == now
    lambda uid, now: {"sub": str(uid), "exp": str(int(now.timestamp()) + 600), "typ": "access"},
    lambda uid, now: {"sub": str(uid + 999), "exp": int(now.timestamp()) + 600, "typ": "access"},
])
def test_forged_or_bad_claims_close(client, clock, payload_fn):
    u, _, _ = mk(client, "alice")
    tok = jwt.encode(payload_fn(u["id"], clock.now), SECRET, algorithm="HS256")
    assert closed_with(client, json.dumps({"type": "auth", "token": tok})) == 1008


def test_alg_none_and_other_key(client, clock):
    u, _, _ = mk(client, "alice")
    p = {"sub": str(u["id"]), "exp": int(clock.now.timestamp()) + 600, "typ": "access"}
    for tok in (jwt.encode(p, None, algorithm="none"), jwt.encode(p, "x" * 40, algorithm="HS256")):
        assert closed_with(client, json.dumps({"type": "auth", "token": tok})) == 1008


def test_expiry_closes_live_socket_before_next_event(client, app, clock):
    a = mk(client, "alice"); b = mk(client, "bobby"); friends(client, a, b)
    cm, ws = open_ws(client, b[1])
    clock.now += timedelta(minutes=61)
    # alice's token also expired by the clock, so re-login to post
    tok = client.post("/auth/login", data={"username": "alice", "password": "password123"}).json()["access_token"]
    assert client.post("/posts", json={"text": "x"}, headers={"Authorization": f"Bearer {tok}"}).status_code == 201
    with pytest.raises(WebSocketDisconnect) as e:
        ws.receive_json()
    assert e.value.code == 1008
    cm.__exit__(None, None, None)
    assert registry_empty(client, app)


# ---------- delivery ----------

def test_delivery_rules_and_privacy(client, app):
    a = mk(client, "alice"); b = mk(client, "bobby"); c = mk(client, "carol"); s = mk(client, "stran"); p = mk(client, "pendy")
    friends(client, a, b); friends(client, a, c)
    assert client.post("/friends/requests", json={"username": "alice"}, headers=p[2]).status_code == 201  # pending
    socks = {k: [open_ws(client, v[1]) for _ in range(n)] for k, v, n in (("a", a, 1), ("b", b, 3), ("c", c, 1), ("s", s, 2), ("p", p, 1))}
    pid = client.post("/posts", json={"text": "hi"}, headers=a[2]).json()["id"]
    for k in ("a", "b", "c"):
        for _, ws in socks[k]:
            m = ws.receive_json()
            assert m["type"] == "post.created" and m["post"]["id"] == pid
            assert "secret.example" not in json.dumps(m)
            quiet(ws)  # exactly once
    for k in ("s", "p"):
        for _, ws in socks[k]:
            quiet(ws)
    # carol cheers: carol sees cheered_by_me true, bob/alice false, count 1
    assert client.post(f"/posts/{pid}/cheer", headers=c[2]).status_code == 200
    got = {}
    for k in ("a", "b", "c"):
        for _, ws in socks[k]:
            m = ws.receive_json()
            assert m["type"] == "cheer.updated" and m["cheer_count"] == 1
            got.setdefault(k, set()).add(m["cheered_by_me"])
            quiet(ws)
    assert got == {"a": {False}, "b": {False}, "c": {True}}
    # repeat cheer is idempotent: no second event
    assert client.post(f"/posts/{pid}/cheer", headers=c[2]).status_code == 200
    quiet(socks["b"][0][1])
    # unfriend bob -> bob gets nothing after
    assert client.delete("/friends/bobby", headers=a[2]).status_code == 204
    client.post("/posts", json={"text": "after"}, headers=a[2])
    for _, ws in socks["b"]:
        quiet(ws)
    assert socks["a"][0][1].receive_json()["post"]["text"] == "after"
    # pending accepted while socket open -> now delivered
    assert client.post("/friends/requests", json={"username": "pendy"}, headers=a[2]).status_code == 200
    client.post("/posts", json={"text": "welcome"}, headers=a[2])
    assert socks["p"][0][1].receive_json()["post"]["text"] == "welcome"
    for group in socks.values():
        for cm, _ in group:
            cm.__exit__(None, None, None)
    assert registry_empty(client, app)


def test_disconnect_churn_leaves_registry_empty(client, app):
    a = mk(client, "alice")
    for _ in range(25):
        cm, ws = open_ws(client, a[1])
        cm.__exit__(None, None, None)
    assert registry_empty(client, app)
    assert client.post("/posts", json={"text": "x"}, headers=a[2]).status_code == 201


# ---------- concurrency with a real connection pool ----------

def test_concurrent_writes_with_open_socket_do_not_exhaust_pool(tmp_path, clock):
    """Each request holds its session's connection; publish must not need a second one meanwhile."""
    url = f"sqlite:///{tmp_path}/pool.db"
    app = create_app(Settings(secret_key=SECRET, database_url=url, token_minutes=60), clock=clock)
    eng = create_engine(url, connect_args={"check_same_thread": False}, pool_size=5, max_overflow=10, pool_timeout=3)
    app.state.engine = eng
    app.state.live.engine = eng
    with TestClient(app) as client:
        a = mk(client, "alice")
        cm, ws = open_ws(client, a[1])
        t0 = time.monotonic()
        with ThreadPoolExecutor(30) as ex:
            codes = list(ex.map(lambda i: client.post("/posts", json={"text": f"p{i}"}, headers=a[2]).status_code, range(30)))
        took = time.monotonic() - t0
        assert codes == [201] * 30, codes
        assert took < 3, took
        ids = {ws.receive_json()["post"]["id"] for _ in range(30)}
        assert len(ids) == 30
        cm.__exit__(None, None, None)
