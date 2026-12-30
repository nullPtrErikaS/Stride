"""Live updates over /ws (B6): first-message auth, delivery rules, expiry and broken sockets."""

from __future__ import annotations

import signal
from contextlib import contextmanager

import anyio
import pytest
from starlette.websockets import WebSocketDisconnect

from stride_api.live import Event, InMemoryBroker
from stride_api.security import create_access_token

from conftest import TEST_SECRET, auth_headers, login

POLICY = 1008


@pytest.fixture(autouse=True)
def _hard_timeout():
    """TestClient websocket receives have no timeout; fail a hung test instead of hanging the suite."""

    def _boom(_sig, _frame):
        raise TimeoutError("websocket test hung")

    old = signal.signal(signal.SIGALRM, _boom)
    signal.alarm(20)
    yield
    signal.alarm(0)
    signal.signal(signal.SIGALRM, old)


@pytest.fixture()
def live(app):
    manager = app.state.live
    manager.auth_timeout = 0.2
    manager.expiry_check_interval = 30.0  # tests that need the periodic check lower it
    return manager


def token_of(headers: dict[str, str]) -> str:
    return headers["Authorization"].split(" ", 1)[1]


@contextmanager
def connected(client, headers, path: str = "/ws"):
    with client.websocket_connect(path) as ws:
        ws.send_json({"type": "auth", "token": token_of(headers)})
        msg = ws.receive_json()
        assert msg["type"] == "ready"
        yield ws


def assert_quiet(ws) -> None:
    """Nothing was queued for this socket before now: the next message is the pong to our ping."""
    ws.send_json({"type": "ping"})
    assert ws.receive_json() == {"type": "pong"}


def assert_closed(ws, code: int = POLICY, reason: str | None = None) -> None:
    with pytest.raises(WebSocketDisconnect) as exc:
        ws.receive_json()
    assert exc.value.code == code
    if reason is not None:
        assert exc.value.reason == reason


def befriend(client, a_headers, b_user, b_headers, a_user) -> None:
    assert client.post("/friends/requests", json={"username": b_user["username"]}, headers=a_headers).status_code == 201
    assert client.post("/friends/requests", json={"username": a_user["username"]}, headers=b_headers).status_code == 200


def post(client, headers, text: str = "ran 5k") -> dict:
    r = client.post("/posts", json={"text": text}, headers=headers)
    assert r.status_code == 201, r.text
    return r.json()


def wait_until(client, predicate, *, tries: int = 200) -> None:
    for _ in range(tries):
        if predicate():
            return
        client.portal.call(anyio.sleep, 0.01)
    raise AssertionError("condition never became true")


# ---------- auth handshake ----------

def test_auth_success_sends_ready(client, live, make_user):
    user, h = make_user("alice")
    with client.websocket_connect("/ws") as ws:
        ws.send_json({"type": "auth", "token": token_of(h)})
        assert ws.receive_json() == {"type": "ready", "user_id": user["id"]}
        assert_quiet(ws)
        assert live.connection_count(user["id"]) == 1
    wait_until(client, lambda: live.connection_count(user["id"]) == 0)


def test_missing_auth_times_out(client, live):
    with client.websocket_connect("/ws") as ws:
        assert_closed(ws, reason="auth timeout")


@pytest.mark.parametrize(
    "message",
    [
        {"type": "auth", "token": "not-a-jwt"},
        {"type": "auth"},
        {"type": "auth", "token": 12345},
        {"type": "hello", "token": "x"},
        ["auth"],
    ],
)
def test_bad_auth_message_closes(client, live, message):
    with client.websocket_connect("/ws") as ws:
        ws.send_json(message)
        assert_closed(ws)


def test_garbage_json_closes(client, live):
    with client.websocket_connect("/ws") as ws:
        ws.send_text("{not json")
        assert_closed(ws)


def test_binary_auth_frame_closes(client, live):
    with client.websocket_connect("/ws") as ws:
        ws.send_bytes(b'{"type":"auth"}')
        assert_closed(ws)


def test_token_signed_with_other_key_closes(client, live, clock, make_user):
    user, _h = make_user("alice")
    forged = create_access_token(user["id"], secret="x" * 40, minutes=60, now=clock())
    with client.websocket_connect("/ws") as ws:
        ws.send_json({"type": "auth", "token": forged})
        assert_closed(ws)


def test_expired_token_at_auth_closes(client, live, clock, make_user):
    _user, h = make_user("alice")
    clock.advance(minutes=61)
    with client.websocket_connect("/ws") as ws:
        ws.send_json({"type": "auth", "token": token_of(h)})
        assert_closed(ws)


def test_unknown_user_closes(client, live, clock):
    ghost = create_access_token(999, secret=TEST_SECRET, minutes=60, now=clock())
    with client.websocket_connect("/ws") as ws:
        ws.send_json({"type": "auth", "token": ghost})
        assert_closed(ws)


def test_query_string_token_is_ignored(client, live, make_user):
    _user, h = make_user("alice")
    with client.websocket_connect(f"/ws?token={token_of(h)}") as ws:
        assert_closed(ws, reason="auth timeout")  # no ready: the query token did nothing
    with client.websocket_connect(f"/ws?token={token_of(h)}") as ws:
        ws.send_json({"type": "auth", "token": "bad"})
        assert_closed(ws)  # and it can't stand in for a bad first-message token


def test_client_leaving_before_auth_is_fine(client, live, make_user):
    user, h = make_user("alice")
    with client.websocket_connect("/ws") as ws:
        ws.close()
    assert live.connection_count(user["id"]) == 0  # never registered
    with connected(client, h) as ws:  # server still serves the next client
        assert_quiet(ws)
        assert live.connection_count(user["id"]) == 1


# ---------- after auth ----------

def test_ping_pong_and_other_messages_ignored(client, live, make_user):
    _user, h = make_user("alice")
    with connected(client, h) as ws:
        ws.send_text("not json")
        ws.send_bytes(b"\x00\x01")
        ws.send_json({"type": "auth", "token": "again"})
        ws.send_json([1, 2])
        assert_quiet(ws)
        assert_quiet(ws)


# ---------- delivery ----------

def test_friend_gets_post_created_once_per_tab(client, live, make_user):
    a, ah = make_user("alice")
    b, bh = make_user("bobby")
    befriend(client, ah, b, bh, a)
    with connected(client, bh) as tab1, connected(client, bh) as tab2:
        assert live.connection_count(b["id"]) == 2
        created = post(client, ah, "ran 5k")
        for tab in (tab1, tab2):
            msg = tab.receive_json()
            assert msg["type"] == "post.created"
            expected = dict(created, cheered_by_me=False)
            assert msg["post"] == expected
            assert_quiet(tab)  # exactly once: nothing else queued behind it


def test_author_gets_own_post(client, live, make_user):
    a, ah = make_user("alice")
    with connected(client, ah) as ws:
        created = post(client, ah)
        msg = ws.receive_json()
        assert msg == {"type": "post.created", "post": created}
        assert_quiet(ws)


def test_non_friend_and_pending_get_nothing(client, live, make_user):
    a, ah = make_user("alice")
    _stranger, sh = make_user("stranger")
    pend, ph = make_user("pending")
    out, oh = make_user("outgoing")
    assert client.post("/friends/requests", json={"username": a["username"]}, headers=ph).status_code == 201
    assert client.post("/friends/requests", json={"username": out["username"]}, headers=ah).status_code == 201
    with connected(client, sh) as s, connected(client, ph) as p, connected(client, oh) as o, connected(client, ah) as me:
        created = post(client, ah)
        assert me.receive_json()["type"] == "post.created"
        cheer = client.post(f"/posts/{created['id']}/cheer", headers=ah)
        assert cheer.status_code == 200
        assert me.receive_json()["type"] == "cheer.updated"
        assert client.delete(f"/posts/{created['id']}", headers=ah).status_code == 204
        assert me.receive_json()["type"] == "post.deleted"
        for ws in (s, p, o):
            assert_quiet(ws)


def test_unfriend_stops_delivery(client, live, make_user):
    a, ah = make_user("alice")
    b, bh = make_user("bobby")
    befriend(client, ah, b, bh, a)
    with connected(client, bh) as ws:
        post(client, ah, "first")
        assert ws.receive_json()["post"]["text"] == "first"
        assert client.delete(f"/friends/{b['username']}", headers=ah).status_code == 204
        post(client, ah, "second")
        assert_quiet(ws)


def test_cheer_and_delete_events(client, live, make_user):
    a, ah = make_user("alice")
    b, bh = make_user("bobby")
    befriend(client, ah, b, bh, a)
    with connected(client, ah) as wa, connected(client, bh) as wb:
        created = post(client, ah)
        assert wa.receive_json()["type"] == "post.created"
        assert wb.receive_json()["type"] == "post.created"
        pid = created["id"]

        assert client.post(f"/posts/{pid}/cheer", headers=bh).status_code == 200
        assert wa.receive_json() == {"type": "cheer.updated", "post_id": pid, "cheer_count": 1, "cheered_by_me": False}
        assert wb.receive_json() == {"type": "cheer.updated", "post_id": pid, "cheer_count": 1, "cheered_by_me": True}

        # cheering again changes nothing, so nothing is sent
        assert client.post(f"/posts/{pid}/cheer", headers=bh).status_code == 200
        assert_quiet(wa)
        assert_quiet(wb)

        assert client.delete(f"/posts/{pid}/cheer", headers=bh).status_code == 200
        assert wa.receive_json() == {"type": "cheer.updated", "post_id": pid, "cheer_count": 0, "cheered_by_me": False}
        assert wb.receive_json() == {"type": "cheer.updated", "post_id": pid, "cheer_count": 0, "cheered_by_me": False}

        # removing a cheer that isn't there changes nothing
        assert client.delete(f"/posts/{pid}/cheer", headers=bh).status_code == 200
        assert_quiet(wb)

        assert client.delete(f"/posts/{pid}", headers=ah).status_code == 204
        assert wa.receive_json() == {"type": "post.deleted", "post_id": pid}
        assert wb.receive_json() == {"type": "post.deleted", "post_id": pid}
        assert_quiet(wa)
        assert_quiet(wb)


def test_event_for_vanished_post_is_dropped(client, live, make_user):
    a, ah = make_user("alice")
    with connected(client, ah) as ws:
        live.handle_event(Event(type="post.created", post_id=4242, author_id=a["id"]))
        live.handle_event(Event(type="cheer.updated", post_id=4242, author_id=a["id"], actor_id=a["id"]))
        assert_quiet(ws)


def test_no_connections_means_no_db_work(client, live, make_user, monkeypatch):
    a, ah = make_user("alice")
    calls = []
    monkeypatch.setattr(live, "_recipients", lambda *a_: calls.append(a_) or {})
    post(client, ah)
    assert calls == []  # the client flushes delivery, so a lookup would have happened by now


# ---------- token expiry ----------

def test_expired_token_closes_on_periodic_check(client, live, clock, make_user):
    _a, ah = make_user("alice")
    live.expiry_check_interval = 0.05
    with connected(client, ah) as ws:
        assert_quiet(ws)
        clock.advance(minutes=61)
        assert_closed(ws, reason="token expired")


def test_expired_token_closes_on_send(client, live, clock, make_user):
    a, ah = make_user("alice")
    b, bh = make_user("bobby")
    befriend(client, ah, b, bh, a)
    with connected(client, bh) as ws:
        clock.advance(minutes=61)
        fresh = auth_headers(login(client, "alice"))  # alice signs in again; bobby's socket token is now stale
        post(client, fresh)  # the post event is the next send; it must not go out on an expired token
        assert_closed(ws, reason="token expired")
    wait_until(client, lambda: live.connection_count(b["id"]) == 0)


# ---------- broken and slow sockets ----------

class FakeSocket:
    """Stands in for a Starlette WebSocket inside the server's event loop."""

    def __init__(self, *, fail_after_ready: bool = False, hang_after_ready: bool = False):
        self.fail_after_ready = fail_after_ready
        self.hang_after_ready = hang_after_ready
        self.sent: list[dict] = []
        self.closed: list[tuple[int, str | None]] = []

    async def send_json(self, data):
        if data["type"] != "ready":
            if self.fail_after_ready:
                raise RuntimeError("socket is dead")
            if self.hang_after_ready:
                await anyio.sleep_forever()
        self.sent.append(data)

    async def receive(self):
        await anyio.sleep_forever()

    async def close(self, code: int = 1000, reason: str | None = None):
        self.closed.append((code, reason))
        raise RuntimeError("already gone")  # closing a dead socket can fail too


def start_fake(client, live, fake, user_id: int) -> None:
    client.portal.start_task_soon(live.serve, fake, user_id, 2**40)
    wait_until(client, lambda: bool(fake.sent))
    assert fake.sent[0] == {"type": "ready", "user_id": user_id}


def test_broken_socket_does_not_stop_others(client, live, make_user):
    a, ah = make_user("alice")
    b, bh = make_user("bobby")
    befriend(client, ah, b, bh, a)
    broken = FakeSocket(fail_after_ready=True)
    start_fake(client, live, broken, b["id"])
    with connected(client, bh) as healthy:
        assert live.connection_count(b["id"]) == 2
        post(client, ah, "one")
        assert healthy.receive_json()["post"]["text"] == "one"
        wait_until(client, lambda: live.connection_count(b["id"]) == 1)
        post(client, ah, "two")
        assert healthy.receive_json()["post"]["text"] == "two"
        assert_quiet(healthy)


def test_slow_socket_is_dropped_when_its_queue_fills(client, live, make_user):
    a, ah = make_user("alice")
    b, bh = make_user("bobby")
    befriend(client, ah, b, bh, a)
    live.max_queue = 2
    slow = FakeSocket(hang_after_ready=True)
    start_fake(client, live, slow, b["id"])
    with connected(client, bh) as healthy:
        for i in range(5):
            post(client, ah, f"p{i}")
            assert healthy.receive_json()["post"]["text"] == f"p{i}"
        wait_until(client, lambda: live.connection_count(b["id"]) == 1)
        assert slow.closed and slow.closed[0][0] == 1013


def test_socket_on_closed_loop_is_dropped(client, live, make_user):
    a, ah = make_user("alice")

    class DeadLoop:
        def call_soon_threadsafe(self, *_a):
            raise RuntimeError("Event loop is closed")

    with connected(client, ah) as ws:
        (conn,) = live._by_user[a["id"]]
        real_loop, conn.loop = conn.loop, DeadLoop()
        post(client, ah)
        assert live.connection_count(a["id"]) == 0
        conn.loop = real_loop
        ws.close()


# ---------- publishing never breaks the HTTP routes ----------

def test_publish_failure_does_not_change_responses(client, app, live, make_user, monkeypatch):
    _a, ah = make_user("alice")

    def explode(_event):
        raise RuntimeError("broker down")

    monkeypatch.setattr(app.state.broker, "publish", explode)
    created = post(client, ah)
    assert client.post(f"/posts/{created['id']}/cheer", headers=ah).status_code == 200
    assert client.delete(f"/posts/{created['id']}/cheer", headers=ah).status_code == 200
    assert client.delete(f"/posts/{created['id']}", headers=ah).status_code == 204


# ---------- broker ----------

def test_in_memory_broker_fans_out_and_isolates_handlers():
    broker = InMemoryBroker()
    got: list[Event] = []

    def bad(_event):
        raise RuntimeError("handler failed")

    unsubscribe_bad = broker.subscribe(bad)
    unsubscribe_good = broker.subscribe(got.append)
    event = Event(type="post.deleted", post_id=1, author_id=2)
    broker.publish(event)
    assert broker.flush()
    assert got == [event]
    unsubscribe_good()
    unsubscribe_good()  # twice is harmless
    unsubscribe_bad()
    broker.publish(event)
    assert broker.flush()
    assert got == [event]
    broker.close()


def test_broker_publish_does_not_wait_for_handlers_and_keeps_order():
    import threading as _t
    import time as _time

    broker = InMemoryBroker()
    release = _t.Event()
    got: list[int] = []

    def slow(ev):
        release.wait(5)
        got.append(ev.post_id)

    broker.subscribe(slow)
    start = _time.monotonic()
    for i in range(1, 51):
        broker.publish(Event(type="post.deleted", post_id=i, author_id=1))
    assert _time.monotonic() - start < 0.5  # publish only queues
    release.set()
    assert broker.flush()
    assert got == list(range(1, 51))
    broker.close()
    broker.publish(Event(type="post.deleted", post_id=99, author_id=1))  # ignored after close
    assert got == list(range(1, 51))


def test_broker_full_queue_drops_instead_of_blocking(caplog):
    import threading as _t

    broker = InMemoryBroker(max_pending=2)
    release = _t.Event()
    broker.subscribe(lambda ev: release.wait(5))
    for i in range(10):
        broker.publish(Event(type="post.deleted", post_id=i, author_id=1))
    assert any("live queue full" in r.message for r in caplog.records)
    release.set()
    assert broker.flush()
    broker.close()


def test_flush_times_out_when_stuck():
    import threading as _t

    broker = InMemoryBroker()
    release = _t.Event()
    broker.subscribe(lambda ev: release.wait(5))
    broker.publish(Event(type="post.deleted", post_id=1, author_id=1))
    assert broker.flush(timeout=0.05) is False
    release.set()
    assert broker.flush()
    broker.close()


def test_concurrent_posts_with_open_socket_dont_exhaust_db_pool(tmp_path):
    """Regression (B6 review): with a file DB and a real pool, 30 parallel posts while a socket is open
    must all succeed quickly; publishing used to need a second DB connection inside the request."""
    import concurrent.futures as cf
    import time as _time

    from fastapi.testclient import TestClient
    from stride_api.config import Settings
    from stride_api.main import create_app
    from conftest import TEST_SECRET

    app = create_app(Settings(secret_key=TEST_SECRET, database_url=f"sqlite:///{tmp_path}/pool.db"))
    with TestClient(app) as c:
        for name in ("poola", "poolb"):
            c.post("/auth/register", json={"username": name, "email": f"{name}@example.com", "password": "password123"})
        ta = c.post("/auth/login", data={"username": "poola", "password": "password123"}).json()["access_token"]
        tb = c.post("/auth/login", data={"username": "poolb", "password": "password123"}).json()["access_token"]
        ha, hb = {"Authorization": f"Bearer {ta}"}, {"Authorization": f"Bearer {tb}"}
        c.post("/friends/requests", json={"username": "poolb"}, headers=ha)
        c.post("/friends/requests/poola/accept", headers=hb)
        with c.websocket_connect("/ws") as ws:
            ws.send_json({"type": "auth", "token": tb})
            assert ws.receive_json()["type"] == "ready"
            start = _time.monotonic()
            with cf.ThreadPoolExecutor(max_workers=30) as pool:
                codes = list(pool.map(lambda i: c.post("/posts", json={"text": f"p{i}"}, headers=ha).status_code, range(30)))
            elapsed = _time.monotonic() - start
            assert codes == [201] * 30
            assert elapsed < 10
            assert app.state.broker.flush()
            got = [ws.receive_json() for _ in range(30)]
            assert [m["type"] for m in got] == ["post.created"] * 30
            assert len({m["post"]["id"] for m in got}) == 30


def test_worker_survives_base_exception_in_handler():
    broker = InMemoryBroker()
    got: list[int] = []

    def die_once(ev):
        if ev.post_id == 1:
            raise SystemExit("handler bailed")
        got.append(ev.post_id)

    broker.subscribe(die_once)
    broker.publish(Event(type="post.deleted", post_id=1, author_id=1))
    broker.publish(Event(type="post.deleted", post_id=2, author_id=1))
    assert broker.flush()
    assert got == [2]
    broker.close()


def test_close_drains_queued_events():
    import time as _time

    broker = InMemoryBroker()
    got: list[int] = []
    broker.subscribe(lambda ev: (_time.sleep(0.002), got.append(ev.post_id)))
    for i in range(200):
        broker.publish(Event(type="post.deleted", post_id=i, author_id=1))
    broker.close()
    assert got == list(range(200))
