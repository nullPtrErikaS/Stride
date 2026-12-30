"""Real-run smoke test for /ws against a running server.

Usage: python3 scripts/ws_smoke.py [http://127.0.0.1:8765]
Registers two fresh users, makes them friends, connects B over a WebSocket, has A post, and checks
B receives post.created. Exits non-zero on any failure.
"""

from __future__ import annotations

import asyncio
import json
import secrets
import sys

import httpx
import websockets


async def main(base: str) -> None:
    ws_url = base.replace("http", "ws", 1) + "/ws"
    tag = secrets.token_hex(3)
    a_name, b_name = f"smoke_a_{tag}", f"smoke_b_{tag}"
    async with httpx.AsyncClient(base_url=base) as http:
        tokens = {}
        for name in (a_name, b_name):
            r = await http.post("/auth/register", json={"username": name, "email": f"{name}@example.com", "password": "password123"})
            assert r.status_code == 201, r.text
            r = await http.post("/auth/login", data={"username": name, "password": "password123"})
            assert r.status_code == 200, r.text
            tokens[name] = r.json()["access_token"]
            print(f"registered {name}")
        ha = {"Authorization": f"Bearer {tokens[a_name]}"}
        hb = {"Authorization": f"Bearer {tokens[b_name]}"}
        r = await http.post("/friends/requests", json={"username": b_name}, headers=ha)
        assert r.status_code == 201, r.text
        r = await http.post("/friends/requests", json={"username": a_name}, headers=hb)
        assert r.status_code == 200 and r.json()["status"] == "accepted", r.text
        print("friends: accepted")

        async with websockets.connect(ws_url) as ws:
            await ws.send(json.dumps({"type": "auth", "token": tokens[b_name]}))
            ready = json.loads(await asyncio.wait_for(ws.recv(), 5))
            print("B got:", ready)
            assert ready["type"] == "ready"

            r = await http.post("/posts", json={"text": "smoke test post"}, headers=ha)
            assert r.status_code == 201, r.text
            print("A posted id", r.json()["id"])

            event = json.loads(await asyncio.wait_for(ws.recv(), 5))
            print("B got:", json.dumps(event))
            assert event["type"] == "post.created"
            assert event["post"]["id"] == r.json()["id"] and event["post"]["cheered_by_me"] is False

            await ws.send(json.dumps({"type": "ping"}))
            pong = json.loads(await asyncio.wait_for(ws.recv(), 5))
            print("B got:", pong)
            assert pong == {"type": "pong"}

        async with websockets.connect(ws_url + f"?token={tokens[b_name]}") as ws:
            await ws.send(json.dumps({"type": "auth", "token": "nope"}))
            try:
                await asyncio.wait_for(ws.recv(), 5)
                raise AssertionError("bad token was not closed")
            except websockets.ConnectionClosed as exc:
                print(f"bad token closed: code={exc.rcvd.code} reason={exc.rcvd.reason!r}")
                assert exc.rcvd.code == 1008
    print("SMOKE OK")


if __name__ == "__main__":
    asyncio.run(main(sys.argv[1] if len(sys.argv) > 1 else "http://127.0.0.1:8765"))
