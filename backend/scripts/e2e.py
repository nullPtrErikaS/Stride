"""End-to-end real run of the Stride API: a real uvicorn process, real HTTP and real WebSockets.

Usage (from backend/):  python3 scripts/e2e.py

Starts ``uvicorn stride_api.main:app`` as a subprocess on a free localhost port, with a fresh SQLite
file in a temp folder and a random STRIDE_SECRET_KEY made for this run only. Waits for /health, then
plays one scenario with three users in different time zones (see SCENARIO below). Prints one line
per step. Exits 0 with a short summary when every step passes, or 1 with the first failed step and
the tail of the server log. The server is always stopped and the temp folder removed.

Proxy env vars are ignored on purpose (httpx ``trust_env=False``, websockets ``proxy=None``): the
server is on 127.0.0.1 and must be reached directly.
"""

from __future__ import annotations

import asyncio
import json
import os
import secrets
import shutil
import socket
import subprocess
import sys
import tempfile
import time
from contextlib import contextmanager
from datetime import UTC, date, datetime
from pathlib import Path
from zoneinfo import ZoneInfo

import httpx
import websockets
from websockets.exceptions import ConnectionClosed

BACKEND = Path(__file__).resolve().parents[1]
PASSWORD = "e2e-password-123"  # throwaway users in a throwaway DB
WS_TIMEOUT = 5.0

SCENARIO = """
register 3 users (Chicago, Tokyo, UTC) -> login -> search -> A->B request, B accepts ->
C->A request, A declines -> A, B, C open sockets -> A posts (A, B get it; C doesn't) ->
B cheers (A gets cheer.updated) -> 25-post feed paging -> C locked out of A's posts ->
profiles hide streaks from strangers -> A deletes a post (B gets post.deleted) ->
unfriend stops delivery -> bad WS auth closes 1008 -> /me streaks
"""


class StepFailed(Exception):
    pass


def check(cond: object, message: str) -> None:
    if not cond:
        raise StepFailed(message)


class Steps:
    def __init__(self) -> None:
        self.current = "start"
        self.done = 0

    @contextmanager
    def step(self, name: str):
        self.current = name
        started = time.monotonic()
        yield
        self.done += 1
        print(f"  ok  {self.done:2d}. {name} ({time.monotonic() - started:.2f}s)", flush=True)


# ---------- server ----------

def free_port() -> int:
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


class Server:
    """uvicorn in a subprocess with its own temp DB and secret. Use as a context manager."""

    def __init__(self) -> None:
        self.tmp = Path(tempfile.mkdtemp(prefix="stride-e2e-"))
        self.db_path = self.tmp / "e2e.db"
        self.log_path = self.tmp / "server.log"
        self.proc: subprocess.Popen | None = None
        self.port = 0
        self._log = None

    @property
    def base(self) -> str:
        return f"http://127.0.0.1:{self.port}"

    def start(self, attempts: int = 3) -> None:
        last = "never started"
        for _ in range(attempts):
            self.port = free_port()
            env = dict(os.environ)
            env["STRIDE_SECRET_KEY"] = secrets.token_hex(32)  # 64 hex chars, new every run
            env["STRIDE_DATABASE_URL"] = f"sqlite:///{self.db_path}"
            env["PYTHONPATH"] = os.pathsep.join(p for p in (str(BACKEND), env.get("PYTHONPATH", "")) if p)
            self._log = open(self.log_path, "ab")
            self.proc = subprocess.Popen(
                [sys.executable, "-m", "uvicorn", "stride_api.main:app",
                 "--host", "127.0.0.1", "--port", str(self.port), "--log-level", "warning"],
                cwd=BACKEND, env=env, stdout=self._log, stderr=subprocess.STDOUT,
            )
            last = self._wait_healthy()
            if last == "ok":
                return
            self.stop()
            if "address already in use" not in self.log_tail().lower():
                break
        raise StepFailed(f"server did not become healthy: {last}")

    def _wait_healthy(self, timeout: float = 20.0) -> str:
        deadline = time.monotonic() + timeout
        with httpx.Client(trust_env=False, timeout=1.0) as http:
            while time.monotonic() < deadline:
                if self.proc.poll() is not None:
                    return f"uvicorn exited with code {self.proc.returncode}"
                try:
                    r = http.get(self.base + "/health")
                    if r.status_code == 200 and r.json() == {"status": "ok"}:
                        return "ok"
                except httpx.HTTPError:
                    pass
                time.sleep(0.1)
        return f"no 200 from /health within {timeout:.0f}s"

    def stop(self) -> None:
        if self.proc is not None and self.proc.poll() is None:
            self.proc.terminate()
            try:
                self.proc.wait(timeout=15)
            except subprocess.TimeoutExpired:
                self.proc.kill()
                self.proc.wait(timeout=5)
        self.proc = None
        if self._log is not None:
            self._log.close()
            self._log = None

    def log_tail(self, lines: int = 30) -> str:
        try:
            return "\n".join(self.log_path.read_text(errors="replace").splitlines()[-lines:])
        except OSError:
            return ""

    def cleanup(self) -> None:
        self.stop()
        shutil.rmtree(self.tmp, ignore_errors=True)


# ---------- clients ----------

class Api:
    def __init__(self, http: httpx.AsyncClient) -> None:
        self.http = http

    async def call(self, method: str, path: str, expect: int, token: str | None = None, **kw) -> httpx.Response:
        headers = kw.pop("headers", {})
        if token:
            headers["Authorization"] = f"Bearer {token}"
        r = await self.http.request(method, path, headers=headers, **kw)
        check(r.status_code == expect, f"{method} {path}: expected {expect}, got {r.status_code}: {r.text[:300]}")
        return r


class Live:
    """One user's socket. Messages to a socket arrive in order, so expectations are strict."""

    def __init__(self, name: str, ws) -> None:
        self.name = name
        self.ws = ws
        self.received = 0

    async def next(self) -> dict:
        try:
            raw = await asyncio.wait_for(self.ws.recv(), WS_TIMEOUT)
        except TimeoutError:
            raise StepFailed(f"{self.name}'s socket got nothing within {WS_TIMEOUT:.0f}s") from None
        except ConnectionClosed as exc:
            raise StepFailed(f"{self.name}'s socket closed unexpectedly: {exc}") from None
        self.received += 1
        return json.loads(raw)

    async def expect(self, kind: str) -> dict:
        msg = await self.next()
        check(msg.get("type") == kind, f"{self.name} expected {kind}, got {msg}")
        return msg

    async def quiet(self) -> None:
        """Prove nothing else is queued for this socket: a ping's pong must be the very next message."""
        await self.ws.send(json.dumps({"type": "ping"}))
        msg = await self.next()
        check(msg == {"type": "pong"}, f"{self.name} should have got nothing, but got {msg}")


async def open_socket(ws_url: str, name: str, token: str, user_id: int) -> Live:
    ws = await websockets.connect(ws_url, proxy=None, open_timeout=WS_TIMEOUT)
    await ws.send(json.dumps({"type": "auth", "token": token}))
    live = Live(name, ws)
    ready = await live.expect("ready")
    check(ready.get("user_id") == user_id, f"{name}'s ready names user {ready.get('user_id')}, expected {user_id}")
    return live


async def expect_ws_close_1008(ws_url: str, first_message: str, what: str) -> None:
    ws = await websockets.connect(ws_url, proxy=None, open_timeout=WS_TIMEOUT)
    try:
        await ws.send(first_message)
        try:
            msg = await asyncio.wait_for(ws.recv(), WS_TIMEOUT)
        except ConnectionClosed as exc:
            code = exc.rcvd.code if exc.rcvd else None
            check(code == 1008, f"{what}: socket closed with {code}, expected 1008")
            return
        except TimeoutError:
            raise StepFailed(f"{what}: socket stayed open for {WS_TIMEOUT:.0f}s") from None
        raise StepFailed(f"{what}: expected close 1008, got message {msg}")
    finally:
        await ws.close()


def today(tz: str) -> date:
    return datetime.now(UTC).astimezone(ZoneInfo(tz)).date()


def today_set(tz: str, before: datetime) -> set[str]:
    """Local date at ``before`` and now: a run that crosses local midnight still passes."""
    zone = ZoneInfo(tz)
    return {before.astimezone(zone).date().isoformat(), today(tz).isoformat()}


async def all_feed_ids(api: Api, token: str, limit: int) -> tuple[list[list[int]], list[dict]]:
    pages, items, cursor = [], [], None
    for _ in range(100):
        params = {"limit": limit, **({"cursor": cursor} if cursor else {})}
        body = (await api.call("GET", "/feed", 200, token, params=params)).json()
        pages.append([i["id"] for i in body["items"]])
        items.extend(body["items"])
        cursor = body["next_cursor"]
        if cursor is None:
            return pages, items
    raise StepFailed("feed paging never ended")


# ---------- scenario ----------

async def scenario(base: str, steps: Steps) -> dict:
    ws_url = base.replace("http", "ws", 1) + "/ws"
    users = {
        "A": {"username": "alice_chi", "email": "Alice.Chi@Example.com", "tz": "America/Chicago", "display_name": "Alice C"},
        "B": {"username": "bea_tokyo", "email": "bea.tokyo@example.com", "tz": "Asia/Tokyo", "display_name": "Bea T"},
        "C": {"username": "cal_utc", "email": "cal.utc@example.com", "tz": "UTC", "display_name": "Cal U"},
    }
    A, B, C = users["A"], users["B"], users["C"]
    sockets: list[Live] = []
    posts = 0
    async with httpx.AsyncClient(base_url=base, trust_env=False, timeout=15.0) as http:
        api = Api(http)
        try:
            with steps.step("register 3 users in Chicago, Tokyo and UTC"):
                for u in users.values():
                    r = await api.call("POST", "/auth/register", 201, json={**u, "password": PASSWORD})
                    me = r.json()
                    check(me["tz"] == u["tz"], f"{u['username']} tz is {me['tz']}")
                    check(me["email"] == u["email"].lower(), f"email not lowercased: {me['email']}")
                    check(me["streak"]["current"] == 0, f"new user streak {me['streak']}")
                    check("password_hash" not in me, "register leaks password_hash")
                    u["id"] = me["id"]
                await api.call("POST", "/auth/register", 409, json={**users["A"], "username": "alice2", "password": PASSWORD})

            with steps.step("login (username and email) and /me"):
                a_tok = (await api.call("POST", "/auth/login", 200, data={"username": "alice_chi", "password": PASSWORD})).json()["access_token"]
                b_tok = (await api.call("POST", "/auth/login", 200, data={"username": "BEA.TOKYO@example.com", "password": PASSWORD})).json()["access_token"]
                c_tok = (await api.call("POST", "/auth/login", 200, data={"username": "cal_utc", "password": PASSWORD})).json()["access_token"]
                await api.call("POST", "/auth/login", 401, data={"username": "alice_chi", "password": "wrong-password"})
                await api.call("GET", "/me", 401, "not-a-token")
                for key, tok in (("A", a_tok), ("B", b_tok), ("C", c_tok)):
                    me = (await api.call("GET", "/me", 200, tok)).json()
                    check(me["id"] == users[key]["id"], f"/me for {key} returned user {me['id']}")

            with steps.step("search"):
                found = (await api.call("GET", "/users/search", 200, a_tok, params={"q": "bea"})).json()
                check([f["username"] for f in found] == ["bea_tokyo"], f"search 'bea' found {found}")
                check(found[0]["relationship"] == "none", f"relationship before request: {found[0]}")
                check("email" not in found[0], "search leaks email")
                found = (await api.call("GET", "/users/search", 200, a_tok, params={"q": "a"})).json()
                check("alice_chi" not in [f["username"] for f in found], "search returns the searcher")

            with steps.step("friend request A -> B, B accepts"):
                r = (await api.call("POST", "/friends/requests", 201, a_tok, json={"username": "bea_tokyo"})).json()
                check(r["status"] == "pending", f"request status {r}")
                incoming = (await api.call("GET", "/friends/requests", 200, b_tok)).json()["incoming"]
                check([i["user"]["username"] for i in incoming] == ["alice_chi"], f"B's incoming {incoming}")
                await api.call("POST", "/friends/requests/alice_chi/accept", 200, b_tok)
                friends = (await api.call("GET", "/friends", 200, a_tok)).json()
                check([f["user"]["username"] for f in friends] == ["bea_tokyo"], f"A's friends {friends}")
                found = (await api.call("GET", "/users/search", 200, a_tok, params={"q": "bea"})).json()
                check(found[0]["relationship"] == "friends", f"relationship after accept: {found[0]}")

            with steps.step("friend request C -> A, A declines"):
                await api.call("POST", "/friends/requests", 201, c_tok, json={"username": "alice_chi"})
                await api.call("POST", "/friends/requests/cal_utc/decline", 204, a_tok)
                reqs = (await api.call("GET", "/friends/requests", 200, a_tok)).json()
                check(reqs == {"incoming": [], "outgoing": []}, f"A's requests after decline {reqs}")
                check((await api.call("GET", "/friends", 200, c_tok)).json() == [], "C has friends after decline")
                await api.call("POST", "/friends/requests/cal_utc/accept", 404, a_tok)

            with steps.step("A, B and C open sockets (first-message auth)"):
                a_ws = await open_socket(ws_url, "A", a_tok, A["id"])
                b_ws = await open_socket(ws_url, "B", b_tok, B["id"])
                c_ws = await open_socket(ws_url, "C", c_tok, C["id"])
                sockets += [a_ws, b_ws, c_ws]

            with steps.step("A posts: A and B get post.created, C gets nothing"):
                before = datetime.now(UTC)
                first = (await api.call("POST", "/posts", 201, a_tok, json={"text": "  Ran 5k before work  "})).json()
                posts += 1
                check(first["text"] == "Ran 5k before work", f"text not trimmed: {first['text']!r}")
                check(first["local_date"] in today_set("America/Chicago", before), f"A's local_date {first['local_date']} is not today in Chicago")
                for live in (a_ws, b_ws):
                    ev = await live.expect("post.created")
                    check(ev["post"]["id"] == first["id"], f"{live.name} got post {ev['post']['id']}, expected {first['id']}")
                    check(ev["post"]["cheered_by_me"] is False, f"{live.name}: cheered_by_me {ev['post']}")
                await c_ws.quiet()

            with steps.step("B cheers: A gets cheer.updated"):
                r = (await api.call("POST", f"/posts/{first['id']}/cheer", 200, b_tok)).json()
                check(r["cheer_count"] == 1 and r["cheered_by_me"] is True, f"cheer response {r}")
                ev = await a_ws.expect("cheer.updated")
                check(ev == {"type": "cheer.updated", "post_id": first["id"], "cheer_count": 1, "cheered_by_me": False}, f"A got {ev}")
                ev = await b_ws.expect("cheer.updated")
                check(ev["cheered_by_me"] is True, f"B got {ev}")
                r = (await api.call("POST", f"/posts/{first['id']}/cheer", 200, b_tok)).json()
                check(r["cheer_count"] == 1, f"second cheer changed count: {r}")
                await a_ws.quiet()  # a repeat cheer is a no-op and sends nothing
                await c_ws.quiet()

            with steps.step("feed paging over 25 posts returns each once, newest first"):
                made = [first["id"]]
                before_b = datetime.now(UTC)
                b_dates = set()
                for i in range(24):
                    tok = b_tok if i % 2 == 1 and i < 20 else a_tok  # 15 by A in all, 10 by B
                    p = (await api.call("POST", "/posts", 201, tok, json={"text": f"Daily step #{i + 2}"})).json()
                    posts += 1
                    made.append(p["id"])
                    if tok == b_tok:
                        b_dates.add(p["local_date"])
                check(b_dates and b_dates <= today_set("Asia/Tokyo", before_b), f"B's local_dates {b_dates} are not today in Tokyo")
                for live in (a_ws, b_ws):
                    got = [(await live.expect("post.created"))["post"]["id"] for _ in range(24)]
                    check(got == made[1:], f"{live.name} got posts {got}, expected {made[1:]}")
                await c_ws.quiet()
                for name, tok in (("A", a_tok), ("B", b_tok)):
                    pages, items = await all_feed_ids(api, tok, limit=7)
                    ids = [i for page in pages for i in page]
                    check([len(p) for p in pages] == [7, 7, 7, 4], f"{name}'s page sizes {[len(p) for p in pages]}")
                    check(len(ids) == len(set(ids)) == 25, f"{name}'s feed has duplicates or gaps: {ids}")
                    check(set(ids) == set(made), f"{name}'s feed ids differ from the posts made")
                    keys = [(i["created_at"], i["id"]) for i in items]
                    stamps = [(datetime.fromisoformat(t), pid) for t, pid in keys]
                    check(stamps == sorted(stamps, reverse=True), f"{name}'s feed is not newest first")

            with steps.step("C can't see or cheer A's posts (404)"):
                await api.call("GET", "/users/alice_chi/posts", 404, c_tok)
                await api.call("POST", f"/posts/{first['id']}/cheer", 404, c_tok)
                await api.call("DELETE", f"/posts/{first['id']}/cheer", 404, c_tok)
                await api.call("DELETE", f"/posts/{first['id']}", 404, c_tok)
                check((await api.call("GET", "/feed", 200, c_tok)).json()["items"] == [], "C's feed shows posts")
                await api.call("GET", "/users/alice_chi/posts", 200, b_tok)
                await a_ws.quiet()

            with steps.step("profiles hide streaks from strangers"):
                stranger = (await api.call("GET", "/users/alice_chi", 200, c_tok)).json()
                check(stranger["relationship"] == "none", f"C sees relationship {stranger['relationship']}")
                check(stranger["streak"] is None and stranger["friend_streak"] is None, f"C sees streaks: {stranger}")
                check("email" not in stranger and "tz" not in stranger, f"profile leaks private fields: {stranger}")
                friend = (await api.call("GET", "/users/alice_chi", 200, b_tok)).json()
                check(friend["relationship"] == "friends", f"B sees relationship {friend['relationship']}")
                check(friend["streak"] is not None and friend["streak"]["current"] == 1, f"B sees A's streak {friend['streak']}")
                check(friend["friend_streak"] is not None, "B sees no friend streak with A")
                own = (await api.call("GET", "/users/alice_chi", 200, a_tok)).json()
                check(own["relationship"] == "self" and own["streak"]["current"] == 1, f"A's own profile {own}")

            with steps.step("A deletes a post: A and B get post.deleted"):
                await api.call("DELETE", f"/posts/{first['id']}", 204, a_tok)
                posts -= 1
                for live in (a_ws, b_ws):
                    ev = await live.expect("post.deleted")
                    check(ev == {"type": "post.deleted", "post_id": first["id"]}, f"{live.name} got {ev}")
                await c_ws.quiet()
                await api.call("DELETE", f"/posts/{first['id']}", 404, a_tok)
                await api.call("POST", f"/posts/{first['id']}/cheer", 404, b_tok)
                ids = [i for page in (await all_feed_ids(api, b_tok, limit=50))[0] for i in page]
                check(len(ids) == 24 and first["id"] not in ids, f"B's feed after delete has {len(ids)} posts")

            with steps.step("unfriend stops delivery"):
                await api.call("DELETE", "/friends/bea_tokyo", 204, a_tok)
                p = (await api.call("POST", "/posts", 201, a_tok, json={"text": "Read 20 pages"})).json()
                posts += 1
                ev = await a_ws.expect("post.created")
                check(ev["post"]["id"] == p["id"], f"A got {ev}")
                await b_ws.quiet()
                await c_ws.quiet()
                feed_b = [i["author"]["username"] for i in (await api.call("GET", "/feed", 200, b_tok, params={"limit": 50})).json()["items"]]
                check("alice_chi" not in feed_b, "B still sees A's posts after unfriend")
                await api.call("GET", "/users/alice_chi/posts", 404, b_tok)
                prof = (await api.call("GET", "/users/alice_chi", 200, b_tok)).json()
                check(prof["streak"] is None and prof["relationship"] == "none", f"B's view of A after unfriend {prof}")

            with steps.step("bad WebSocket auth closes with 1008"):
                await expect_ws_close_1008(ws_url, json.dumps({"type": "auth", "token": "not-a-jwt"}), "bad token")
                await expect_ws_close_1008(ws_url, json.dumps({"type": "auth", "token": a_tok + "x"}), "tampered token")
                await expect_ws_close_1008(ws_url, json.dumps({"type": "ping"}), "no auth first")
                await expect_ws_close_1008(ws_url + f"?token={a_tok}", "hello", "token only in query string")
                await a_ws.quiet()  # the good socket is unaffected

            with steps.step("/me streak is 1 after posting today"):
                for key, tok, expect_current in (("A", a_tok, 1), ("B", b_tok, 1), ("C", c_tok, 0)):
                    s = (await api.call("GET", "/me", 200, tok)).json()["streak"]
                    tz = users[key]["tz"]
                    check(s["current"] == expect_current, f"{key} ({tz}) streak {s}, expected current {expect_current}")
                    if expect_current:
                        check(s["alive"] is True and s["last_date"] in today_set(tz, before), f"{key} ({tz}) streak {s}")
                    else:
                        check(s["last_date"] is None, f"{key} never posted but last_date is {s['last_date']}")
        finally:
            for live in sockets:
                await live.ws.close()
    return {"posts": posts, "events": sum(live.received for live in sockets)}


def main() -> int:
    started = time.monotonic()
    steps = Steps()
    server = Server()
    print(f"stride e2e: temp dir {server.tmp}", flush=True)
    try:
        with steps.step("start uvicorn and wait for /health"):
            server.start()
        print(f"  server on {server.base}", flush=True)
        stats = asyncio.run(scenario(server.base, steps))
    except StepFailed as exc:
        print(f"\nE2E FAILED at step {steps.done + 1} ({steps.current}): {exc}", file=sys.stderr)
        tail = server.log_tail()
        if tail:
            print("--- server log (tail) ---\n" + tail, file=sys.stderr)
        return 1
    except Exception as exc:  # noqa: BLE001 - report anything unexpected as a failed step
        print(f"\nE2E FAILED at step {steps.done + 1} ({steps.current}): {type(exc).__name__}: {exc}", file=sys.stderr)
        tail = server.log_tail()
        if tail:
            print("--- server log (tail) ---\n" + tail, file=sys.stderr)
        return 1
    finally:
        server.cleanup()
    check_gone = not server.tmp.exists()
    print(
        f"E2E OK: {steps.done} steps, 3 users, {stats['posts']} posts left, {stats['events']} socket messages, "
        f"{time.monotonic() - started:.1f}s; server stopped, temp DB {'removed' if check_gone else 'NOT removed'}"
    )
    return 0 if check_gone else 1


if __name__ == "__main__":
    sys.exit(main())
