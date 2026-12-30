"""WebSocket endpoint for live updates (B6).

Protocol: connect to /ws, then send ``{"type": "auth", "token": "<JWT>"}`` as the first message within
the manager's ``auth_timeout``. The server answers ``{"type": "ready", "user_id": N}`` and then pushes
``post.created``, ``post.deleted`` and ``cheer.updated`` events. ``{"type": "ping"}`` gets
``{"type": "pong"}``; anything else is ignored. Tokens in the query string are never read, so they
can't leak into access logs. Any auth problem closes the socket with 1008.
"""

from __future__ import annotations

import json

import anyio
from fastapi import APIRouter, WebSocket
from sqlmodel import Session

from ..live import POLICY_VIOLATION, ConnectionManager
from ..models import User
from ..security import TokenError, decode_access_token

router = APIRouter(tags=["live"])


def _token_from(text: str | None) -> str | None:
    if text is None:
        return None
    try:
        data = json.loads(text)
    except ValueError:
        return None
    if not isinstance(data, dict) or data.get("type") != "auth":
        return None
    token = data.get("token")
    return token if isinstance(token, str) else None


def _authenticate(websocket: WebSocket, token: str) -> tuple[int, int] | None:
    """(user_id, exp) for a valid token of an existing user, else None. Blocking: runs in a thread."""
    state = websocket.app.state
    try:
        user_id, exp = decode_access_token(
            token, secret=state.settings.secret_key, now=state.clock(), algorithm=state.settings.jwt_algorithm
        )
    except TokenError:
        return None
    with Session(state.engine) as session:
        if session.get(User, user_id) is None:
            return None
    return user_id, exp


async def _reject(websocket: WebSocket, reason: str) -> None:
    try:
        await websocket.close(code=POLICY_VIOLATION, reason=reason)
    except RuntimeError:  # pragma: no cover - client vanished while we were closing
        pass


@router.websocket("/ws")
async def live_updates(websocket: WebSocket) -> None:
    manager: ConnectionManager = websocket.app.state.live
    await websocket.accept()
    message = None
    with anyio.move_on_after(manager.auth_timeout):
        message = await websocket.receive()
    if message is None:
        await _reject(websocket, "auth timeout")
        return
    if message["type"] == "websocket.disconnect":
        return
    token = _token_from(message.get("text"))
    if token is None:
        await _reject(websocket, "auth required")
        return
    auth = await anyio.to_thread.run_sync(_authenticate, websocket, token)
    if auth is None:
        await _reject(websocket, "invalid token")
        return
    user_id, exp = auth
    await manager.serve(websocket, user_id, exp)
