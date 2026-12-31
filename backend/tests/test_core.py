import pytest

from stride_api.config import Settings, settings_from_env
from stride_api.timeutil import as_utc, valid_tz
from datetime import UTC, datetime, timedelta, timezone


def test_health(client):
    r = client.get("/health")
    assert r.status_code == 200
    assert r.json() == {"status": "ok"}


def test_missing_secret_fails_fast():
    with pytest.raises(RuntimeError, match="STRIDE_SECRET_KEY"):
        settings_from_env({})


def test_short_secret_rejected():
    with pytest.raises(ValueError, match="at least 32"):
        Settings(secret_key="short")


def test_exactly_min_secret_ok():
    assert Settings(secret_key="x" * 32).secret_key == "x" * 32


def test_bad_token_minutes_rejected():
    with pytest.raises(ValueError):
        Settings(secret_key="x" * 40, token_minutes=0)


def test_settings_from_env_reads_values():
    s = settings_from_env({
        "STRIDE_SECRET_KEY": "k" * 40, "STRIDE_DATABASE_URL": "sqlite://",
        "STRIDE_CORS_ORIGINS": "http://a.test, http://b.test ,", "STRIDE_TOKEN_MINUTES": "5",
    })
    assert s.database_url == "sqlite://"
    assert s.cors_origins == ("http://a.test", "http://b.test")
    assert s.token_minutes == 5


def test_settings_defaults():
    s = settings_from_env({"STRIDE_SECRET_KEY": "k" * 40})
    assert s.cors_origins == ("http://localhost:3000",)
    assert s.token_minutes == 60
    assert s.database_url.startswith("sqlite")


@pytest.mark.parametrize("name", ["", " UTC", "../etc/passwd", "/etc/localtime", "Mars/Olympus", "America/Chicag"])
def test_valid_tz_rejects(name):
    with pytest.raises(ValueError):
        valid_tz(name)


def test_valid_tz_accepts():
    assert valid_tz("America/Chicago") == "America/Chicago"


def test_as_utc():
    naive = datetime(2026, 1, 1, 12, 0)
    assert as_utc(naive) == datetime(2026, 1, 1, 12, 0, tzinfo=UTC)
    plus2 = datetime(2026, 1, 1, 14, 0, tzinfo=timezone(timedelta(hours=2)))
    assert as_utc(plus2).hour == 12 and as_utc(plus2).tzinfo == UTC


def test_cors_allows_configured_origin_only(client):
    ok = client.options("/health", headers={"Origin": "http://localhost:3000", "Access-Control-Request-Method": "GET"})
    assert ok.headers.get("access-control-allow-origin") == "http://localhost:3000"
    bad = client.options("/health", headers={"Origin": "http://evil.test", "Access-Control-Request-Method": "GET"})
    assert "access-control-allow-origin" not in bad.headers


def test_openapi_lists_routes(client):
    paths = client.get("/openapi.json").json()["paths"]
    assert {"/auth/register", "/auth/login", "/me", "/health"} <= set(paths)


@pytest.mark.parametrize("name", ["localtime", "Factory", "posixrules", "right/UTC", "posix/UTC", "A" * 65])
def test_valid_tz_rejects_odd_zones(name):
    with pytest.raises(ValueError):
        valid_tz(name)


def test_secret_not_in_repr():
    assert "s3cr3t" not in repr(Settings(secret_key="s3cr3t" * 10))


def test_cors_origin_regex_from_env():
    s = settings_from_env({"STRIDE_SECRET_KEY": "k" * 40, "STRIDE_CORS_ORIGIN_REGEX": r" https://stride(-[a-z0-9-]+)?\.vercel\.app "})
    assert s.cors_origin_regex == r"https://stride(-[a-z0-9-]+)?\.vercel\.app"
    assert settings_from_env({"STRIDE_SECRET_KEY": "k" * 40, "STRIDE_CORS_ORIGIN_REGEX": "  "}).cors_origin_regex is None


def test_bad_cors_origin_regex_rejected():
    with pytest.raises(ValueError, match="STRIDE_CORS_ORIGIN_REGEX"):
        Settings(secret_key="x" * 40, cors_origin_regex="(unclosed")


def test_cors_origin_regex_allows_matching_origins_only():
    from fastapi.testclient import TestClient
    from stride_api.main import create_app

    app = create_app(Settings(secret_key="x" * 40, database_url="sqlite://",
                              cors_origin_regex=r"https://stride(-[a-z0-9-]+)?\.vercel\.app"))
    with TestClient(app) as c:
        def allowed(origin: str) -> str | None:
            r = c.options("/health", headers={"Origin": origin, "Access-Control-Request-Method": "GET"})
            return r.headers.get("access-control-allow-origin")

        assert allowed("https://stride.vercel.app") == "https://stride.vercel.app"
        assert allowed("https://stride-git-main-someone.vercel.app") == "https://stride-git-main-someone.vercel.app"
        assert allowed("http://localhost:3000") == "http://localhost:3000"  # the plain list still applies
        assert allowed("https://stride.vercel.app.evil.test") is None
        assert allowed("https://evilstride.vercel.app") is None
        assert allowed("http://stride.vercel.app") is None
