"""Live updates (B6): a broker for domain events and a manager for open WebSockets.

Flow: an HTTP route commits, then calls ``publish(Event(...))``, which only queues it. The broker's
single delivery thread hands each event, in order, to every subscriber; the ConnectionManager is one. The manager works out recipients from the database at that
moment (author or cheerer plus the author's *accepted* friends, limited to users with an open socket),
builds each recipient's message, and hands it to that socket's queue on the event loop.

Thread-to-loop handoff
----------------------
FastAPI runs sync routes in a worker thread, while every socket lives on the event loop. Each
connection stores the loop it was opened on (``asyncio.get_running_loop()`` inside ``serve``). The
manager does its blocking database work in the broker's delivery thread (never a request thread, so
a request never holds two DB connections), then calls
``loop.call_soon_threadsafe(self._enqueue, conn, message)``. ``_enqueue`` therefore only ever runs on
the loop, so the per-socket ``asyncio.Queue`` is touched by one thread only. The registry of
connections is a dict guarded by a ``threading.Lock`` because both sides read or change it.

Each socket has its own sender task draining its queue. A send that fails, or a queue that fills
because the client stopped reading, drops only that socket; others are unaffected. Messages to one
socket go out in the order they were queued, so a ping sent after an event is answered after it.

``handle_event`` blocks on the database: call it from a worker thread, never directly on the loop. A
Redis broker (B7) would receive events in a loop task and pass them on with ``anyio.to_thread``.
"""

from __future__ import annotations

import asyncio
import json
import logging
import queue
import threading
import time
from collections.abc import Callable
from dataclasses import dataclass
from datetime import datetime
from typing import Annotated, Any, Literal, Protocol

import anyio
from fastapi import Depends, Request
from sqlalchemy.engine import Engine
from sqlmodel import Session, col, select

from .models import Cheer, Post
from .social import friend_ids, posts_out

log = logging.getLogger(__name__)

EventType = Literal["post.created", "post.deleted", "cheer.updated"]

POLICY_VIOLATION = 1008
INTERNAL_ERROR = 1011
TRY_AGAIN_LATER = 1013


@dataclass(frozen=True)
class Event:
    """What happened, with just enough to find recipients later. Plain values so it can be serialised."""

    type: EventType
    post_id: int
    author_id: int
    actor_id: int | None = None  # the cheerer, for cheer.updated


Handler = Callable[[Event], None]


class Broker(Protocol):
    def publish(self, event: Event) -> None:
        """Queue an event for delivery. Must not block on delivery or touch the DB."""
        ...

    def subscribe(self, handler: Handler) -> Callable[[], None]:
        """Register a handler; returns a function that unsubscribes it."""
        ...


class InMemoryBroker:
    """Single-process broker with one delivery thread.

    ``publish`` only puts the event on a bounded queue and returns, so an HTTP request never waits on
    delivery and never holds a second DB connection. One worker thread calls the handlers in order,
    which also gives every socket the events in the order they were published. If the queue is full
    (handlers far behind), the event is dropped and logged rather than slowing requests down.
    """

    def __init__(self, max_pending: int = 10_000) -> None:
        self._lock = threading.Lock()
        self._handlers: list[Handler] = []
        self._queue: queue.Queue[Event | None] = queue.Queue(maxsize=max_pending)
        self._thread: threading.Thread | None = None
        self._closed = False

    def subscribe(self, handler: Handler) -> Callable[[], None]:
        with self._lock:
            self._handlers.append(handler)

        def unsubscribe() -> None:
            with self._lock:
                if handler in self._handlers:
                    self._handlers.remove(handler)

        return unsubscribe

    def _ensure_worker(self) -> None:
        with self._lock:
            if self._thread is None and not self._closed:
                self._thread = threading.Thread(target=self._run, name="stride-live", daemon=True)
                self._thread.start()

    def publish(self, event: Event) -> None:
        if self._closed:
            return
        self._ensure_worker()
        try:
            self._queue.put_nowait(event)
        except queue.Full:
            log.error("live queue full; dropping %s", event)

    def _run(self) -> None:
        while True:
            event = self._queue.get()
            try:
                if event is None:
                    return
                with self._lock:
                    handlers = list(self._handlers)
                for handler in handlers:
                    try:
                        handler(event)
                    except BaseException:  # noqa: BLE001 - one bad handler must not kill delivery
                        log.exception("live handler failed for %s", event)
            finally:
                self._queue.task_done()

    def flush(self, timeout: float = 5.0) -> bool:
        """Wait until every published event has been handled. For tests and shutdown."""
        deadline = time.monotonic() + timeout
        while self._queue.unfinished_tasks:
            if time.monotonic() > deadline:
                return False
            time.sleep(0.005)
        return True

    def close(self, timeout: float = 30.0) -> None:
        """Stop taking events, deliver what's queued (up to ``timeout`` seconds), then stop the worker."""
        with self._lock:
            self._closed = True
            thread = self._thread
        if thread is not None:
            self._queue.put(None)
            thread.join(timeout=timeout)
            if thread.is_alive():
                log.warning("live worker still busy after %.0fs; %d events not delivered", timeout, self._queue.qsize())


def get_publisher(request: Request) -> Handler:
    """Dependency: a publish function that never raises, so live updates can't break an HTTP response."""
    broker: Broker = request.app.state.broker

    def publish(event: Event) -> None:
        try:
            broker.publish(event)
        except Exception:
            log.exception("publishing %s failed", event)

    return publish


Publish = Annotated[Handler, Depends(get_publisher)]


class _Connection:
    def __init__(self, ws: Any, user_id: int, exp: int, loop: asyncio.AbstractEventLoop, max_queue: int) -> None:
        self.ws = ws
        self.user_id = user_id
        self.exp = exp
        self.loop = loop
        self.queue: asyncio.Queue[dict] = asyncio.Queue(maxsize=max_queue)
        self.closing = False
        self.close_with: tuple[int, str] | None = None  # set when the server decides to close
        self.tg: anyio.abc.TaskGroup | None = None


class ConnectionManager:
    """Per-user set of open sockets (a user may have several tabs) and delivery of events to them."""

    def __init__(
        self,
        engine: Engine,
        clock: Callable[[], datetime],
        *,
        auth_timeout: float = 5.0,
        expiry_check_interval: float = 30.0,
        max_queue: int = 256,
    ) -> None:
        self.engine = engine
        self.clock = clock
        self.auth_timeout = auth_timeout
        self.expiry_check_interval = expiry_check_interval
        self.max_queue = max_queue
        self._lock = threading.Lock()
        self._by_user: dict[int, set[_Connection]] = {}

    # ---------- registry (any thread) ----------

    def connection_count(self, user_id: int) -> int:
        with self._lock:
            return len(self._by_user.get(user_id, ()))

    def _add(self, conn: _Connection) -> None:
        with self._lock:
            self._by_user.setdefault(conn.user_id, set()).add(conn)

    def _remove(self, conn: _Connection) -> None:
        with self._lock:
            conns = self._by_user.get(conn.user_id)
            if conns is not None:
                conns.discard(conn)
                if not conns:
                    del self._by_user[conn.user_id]

    def _snapshot(self) -> dict[int, list[_Connection]]:
        with self._lock:
            return {uid: list(conns) for uid, conns in self._by_user.items()}

    def expired(self, exp: int) -> bool:
        """Same rule as decode_access_token: a token is dead once the app clock reaches exp."""
        return exp <= int(self.clock().timestamp())

    # ---------- publishing side (worker thread) ----------

    def handle_event(self, event: Event) -> None:
        """Broker handler. Blocks on the database, so call it off the event loop."""
        targets = self._snapshot()
        if not targets:
            return
        for user_id, message in self._recipients(event, set(targets)).items():
            for conn in targets.get(user_id, ()):
                self._hand_off(conn, message)

    def _recipients(self, event: Event, connected: set[int]) -> dict[int, dict]:
        """Message per connected recipient, from the database as it is now."""
        with Session(self.engine) as session:
            audience = {event.author_id, *friend_ids(session, event.author_id)}
            if event.actor_id is not None:
                audience.add(event.actor_id)
            targets = audience & connected
            if not targets:
                return {}
            if event.type == "post.deleted":
                return {uid: {"type": "post.deleted", "post_id": event.post_id} for uid in targets}
            post = session.get(Post, event.post_id)
            if post is None:  # deleted before we got here; its post.deleted follows
                return {}
            base = posts_out(session, [post], event.author_id)[0]
            cheered = set(
                session.exec(
                    select(Cheer.user_id).where(Cheer.post_id == post.id, col(Cheer.user_id).in_(list(targets)))
                ).all()
            )
        if event.type == "post.created":
            return {
                uid: {"type": "post.created", "post": base.model_copy(update={"cheered_by_me": uid in cheered}).model_dump(mode="json")}
                for uid in targets
            }
        return {
            uid: {"type": "cheer.updated", "post_id": post.id, "cheer_count": base.cheer_count, "cheered_by_me": uid in cheered}
            for uid in targets
        }

    def _hand_off(self, conn: _Connection, message: dict) -> None:
        try:
            conn.loop.call_soon_threadsafe(self._enqueue, conn, message)
        except RuntimeError:  # its loop is closed; the socket is gone
            self._remove(conn)

    # ---------- socket side (event loop) ----------

    def _enqueue(self, conn: _Connection, message: dict) -> None:
        if conn.closing:
            return
        try:
            conn.queue.put_nowait(message)
        except asyncio.QueueFull:
            log.warning("dropping slow live socket of user %s", conn.user_id)
            self._close(conn, TRY_AGAIN_LATER, "too slow")

    async def serve(self, ws: Any, user_id: int, exp: int) -> None:
        """Run an authenticated socket until it closes. Sends ``ready`` first."""
        conn = _Connection(ws, user_id, exp, asyncio.get_running_loop(), self.max_queue)
        conn.queue.put_nowait({"type": "ready", "user_id": user_id})
        try:
            async with anyio.create_task_group() as tg:
                conn.tg = tg
                self._add(conn)  # no await since tg was set, so no event can arrive before it
                tg.start_soon(self._sender, conn)
                tg.start_soon(self._receiver, conn)
                tg.start_soon(self._watch_expiry, conn)
        finally:
            conn.closing = True
            self._remove(conn)
        if conn.close_with is not None:
            code, reason = conn.close_with
            try:
                await ws.close(code=code, reason=reason)
            except Exception:
                pass  # the socket is already gone

    def _close(self, conn: _Connection, code: int, reason: str) -> None:
        """Stop this socket's tasks (loop thread only); ``serve`` then closes it with code and reason.

        Synchronous so it also works from ``_enqueue``, which runs as a plain loop callback, not a task.
        """
        if conn.closing:
            return
        conn.closing = True
        conn.close_with = (code, reason)
        self._remove(conn)
        conn.tg.cancel_scope.cancel()

    async def _sender(self, conn: _Connection) -> None:
        while True:
            message = await conn.queue.get()
            if self.expired(conn.exp):
                self._close(conn, POLICY_VIOLATION, "token expired")
                return
            try:
                await conn.ws.send_json(message)
            except Exception:
                log.info("live send to user %s failed; dropping socket", conn.user_id)
                self._close(conn, INTERNAL_ERROR, "send failed")
                return

    async def _receiver(self, conn: _Connection) -> None:
        while True:
            message = await conn.ws.receive()
            if message["type"] == "websocket.disconnect":
                conn.closing = True
                conn.tg.cancel_scope.cancel()
                return
            text = message.get("text")
            if text is None:
                continue
            try:
                data = json.loads(text)
            except ValueError:
                continue
            if isinstance(data, dict) and data.get("type") == "ping":
                self._enqueue(conn, {"type": "pong"})

    async def _watch_expiry(self, conn: _Connection) -> None:
        while True:
            await anyio.sleep(self.expiry_check_interval)
            if self.expired(conn.exp):
                self._close(conn, POLICY_VIOLATION, "token expired")
                return
