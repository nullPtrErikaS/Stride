"""App factory. Run with: uvicorn stride_api.main:app (reads settings from env)."""

from __future__ import annotations

from collections.abc import Callable
from contextlib import asynccontextmanager
from datetime import datetime

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from .config import Settings, settings_from_env
from .db import create_tables, make_engine
from .live import Broker, ConnectionManager, InMemoryBroker
from .routers import auth, friends, posts, ws
from .timeutil import utcnow


def create_app(
    settings: Settings, *, clock: Callable[[], datetime] = utcnow, broker: Broker | None = None
) -> FastAPI:
    engine = make_engine(settings.database_url)

    @asynccontextmanager
    async def lifespan(app: FastAPI):
        create_tables(engine)
        yield
        close = getattr(app.state.broker, "close", None)
        if close is not None:
            close()
        engine.dispose()

    app = FastAPI(title="Stride API", version="0.1.0", lifespan=lifespan)
    app.state.settings = settings
    app.state.engine = engine
    app.state.clock = clock
    # Live updates: routes publish to the broker; the manager delivers to open sockets.
    app.state.broker = broker if broker is not None else InMemoryBroker()
    app.state.live = ConnectionManager(engine, clock)
    app.state.broker.subscribe(app.state.live.handle_event)
    app.add_middleware(
        CORSMiddleware, allow_origins=list(settings.cors_origins), allow_origin_regex=settings.cors_origin_regex,
        allow_credentials=False,
        allow_methods=["GET", "POST", "PATCH", "DELETE"], allow_headers=["Authorization", "Content-Type"],
    )
    app.include_router(auth.router)
    app.include_router(friends.router)
    app.include_router(posts.router)
    app.include_router(ws.router)

    @app.get("/health", tags=["meta"])
    def health() -> dict[str, str]:
        return {"status": "ok"}

    return app


def _app_from_env() -> FastAPI:  # pragma: no cover - exercised by the real-run check
    return create_app(settings_from_env())


def __getattr__(name: str):  # pragma: no cover - lazy so importing the package needs no env
    if name == "app":
        return _app_from_env()
    raise AttributeError(name)
