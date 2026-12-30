"""scripts/start.sh (the hosted demo's start command) seeds once, serves, and rotates the key per boot."""

from __future__ import annotations

import json
import os
import shutil
import socket
import subprocess
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path

import pytest

BACKEND = Path(__file__).resolve().parents[1]
SCRIPT = BACKEND / "scripts" / "start.sh"
SECRET = "s" * 64

pytestmark = pytest.mark.skipif(shutil.which("sh") is None, reason="needs a POSIX sh")


def _free_port() -> int:
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


def _env(db: Path, port: int, **extra: str) -> dict[str, str]:
    env = {k: v for k, v in os.environ.items() if not k.startswith("STRIDE_")}
    # start.sh runs `python3`; make sure it is this interpreter, with the same packages.
    shim = db.parent / "bin"
    shim.mkdir(exist_ok=True)
    (shim / "python3").unlink(missing_ok=True)
    (shim / "python3").symlink_to(sys.executable)
    env["PATH"] = f"{shim}{os.pathsep}{env.get('PATH', '')}"
    env["PYTHONPATH"] = os.pathsep.join(p for p in sys.path if p)
    env.update(STRIDE_DATABASE_URL=f"sqlite:///{db}", PORT=str(port), NO_PROXY="127.0.0.1", no_proxy="127.0.0.1")
    env.update(extra)
    return env


def _get(url: str, token: str | None = None) -> int:
    req = urllib.request.Request(url, headers={"Authorization": f"Bearer {token}"} if token else {})
    opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))
    try:
        with opener.open(req, timeout=5) as r:
            return r.status
    except urllib.error.HTTPError as e:
        return e.code


def _login(base: str) -> str:
    data = urllib.parse.urlencode({"username": "demo_maya", "password": "demo-password-123"}).encode()
    opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))
    with opener.open(urllib.request.Request(f"{base}/auth/login", data=data), timeout=10) as r:
        return json.load(r)["access_token"]


class _Server:
    def __init__(self, env: dict[str, str]):
        self.base = f"http://127.0.0.1:{env['PORT']}"
        self.proc = subprocess.Popen(["sh", str(SCRIPT)], env=env, stdout=subprocess.PIPE,
                                     stderr=subprocess.STDOUT, text=True)

    def __enter__(self) -> "_Server":
        deadline = time.monotonic() + 60
        while time.monotonic() < deadline:
            if self.proc.poll() is not None:
                raise AssertionError(f"start.sh exited early:\n{self.proc.stdout.read()}")
            try:
                if _get(f"{self.base}/health") == 200:
                    return self
            except OSError:
                pass
            time.sleep(0.2)
        raise AssertionError("server did not come up")

    def __exit__(self, *exc) -> None:
        self.proc.terminate()
        try:
            self.output = self.proc.communicate(timeout=10)[0]
        except subprocess.TimeoutExpired:  # pragma: no cover
            self.proc.kill()
            self.output = self.proc.communicate()[0]


def test_demo_boot_seeds_then_keeps_data_and_rotates_key(tmp_path):
    db = tmp_path / "demo.db"
    with _Server(_env(db, _free_port(), STRIDE_SECRET_KEY=SECRET, STRIDE_SEED_DEMO="1")) as first:
        token = _login(first.base)
        assert _get(f"{first.base}/me", token) == 200
    assert "seeded" in first.output

    # Second boot on the same file: the demo users are kept, old tokens no longer work.
    with _Server(_env(db, _free_port(), STRIDE_SECRET_KEY=SECRET, STRIDE_SEED_DEMO="1")) as second:
        assert _get(f"{second.base}/me", token) == 401
        assert _get(f"{second.base}/me", _login(second.base)) == 200
    assert "already exist" in second.output


def test_plain_boot_does_not_seed(tmp_path):
    db = tmp_path / "plain.db"
    with _Server(_env(db, _free_port(), STRIDE_SECRET_KEY=SECRET)) as srv:
        assert _get(f"{srv.base}/health") == 200
    assert "seeded" not in srv.output


def test_demo_boot_needs_a_secret(tmp_path):
    run = subprocess.run(["sh", str(SCRIPT)], env=_env(tmp_path / "x.db", _free_port(), STRIDE_SEED_DEMO="1"),
                         capture_output=True, text=True, timeout=30)
    assert run.returncode != 0 and "STRIDE_SECRET_KEY" in run.stderr
