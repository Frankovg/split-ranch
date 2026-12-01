"""B3: on shutdown the app closes what it created, and leaves injected objects alone.

On start-up it opens a first connection of the engine it created (never an injected one).
"""

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine

from split_ranch import main
from split_ranch.core.db import warm_up
from split_ranch.core.security import TokenVerifier
from split_ranch.core.settings import Settings
from split_ranch.integrations.expo_push import ExpoPushClient
from tests.conftest import ISSUER, FakeJWKS, SigningKey


def _settings() -> Settings:
    return Settings(
        app_env="test",
        supabase_url="https://test-project.supabase.co",
        sentry_dsn=None,
        supabase_secret_key=None,
        push_enabled=True,
        log_json=False,
        log_level="WARNING",
    )


def _verifier(signing_key: SigningKey) -> TokenVerifier:
    return TokenVerifier(
        jwks_url="https://unused.invalid", issuer=ISSUER, key_source=FakeJWKS([signing_key])
    )


@pytest.fixture(autouse=True)
def warmed(monkeypatch: pytest.MonkeyPatch) -> list[object]:
    """Engines the app warmed up on start-up; none is really connected to."""
    engines: list[object] = []
    monkeypatch.setattr(main, "warm_up", engines.append)
    return engines


class Tracked:
    """Records which resources were closed (an engine and an Expo client never connected)."""

    def __init__(self, monkeypatch: pytest.MonkeyPatch) -> None:
        self.closed: list[str] = []
        self.engine = create_engine("postgresql+psycopg://unused@localhost:1/unused")
        self.push = ExpoPushClient()
        monkeypatch.setattr(self.engine, "dispose", lambda: self.closed.append("engine"))
        monkeypatch.setattr(self.push, "close", lambda: self.closed.append("push"))


def test_owned_engine_and_push_client_are_closed(
    monkeypatch: pytest.MonkeyPatch, signing_key: SigningKey
) -> None:
    owned = Tracked(monkeypatch)
    monkeypatch.setattr(main, "create_db_engine", lambda _settings: owned.engine)
    monkeypatch.setattr(main, "ExpoPushClient", lambda **_kwargs: owned.push)
    app = main.create_app(_settings(), token_verifier=_verifier(signing_key))
    with TestClient(app):
        assert owned.closed == []
    assert sorted(owned.closed) == ["engine", "push"]


def test_injected_engine_and_push_client_are_left_open(
    monkeypatch: pytest.MonkeyPatch, signing_key: SigningKey
) -> None:
    injected = Tracked(monkeypatch)
    app = main.create_app(
        _settings(),
        engine=injected.engine,
        push_client=injected.push,
        token_verifier=_verifier(signing_key),
    )
    with TestClient(app):
        pass
    assert injected.closed == []


def test_only_the_owned_engine_is_warmed_up_on_start(
    monkeypatch: pytest.MonkeyPatch, signing_key: SigningKey, warmed: list[object]
) -> None:
    owned = Tracked(monkeypatch)
    monkeypatch.setattr(main, "create_db_engine", lambda _settings: owned.engine)
    with TestClient(main.create_app(_settings(), token_verifier=_verifier(signing_key))):
        assert warmed == [owned.engine]

    warmed.clear()
    injected = Tracked(monkeypatch)
    app = main.create_app(
        _settings(), engine=injected.engine, token_verifier=_verifier(signing_key)
    )
    with TestClient(app):
        assert warmed == []


def test_a_failing_warm_up_is_only_logged() -> None:
    # 127.0.0.1, not localhost: one address to try. Without a connect timeout a refused
    # connection can hang for minutes on Windows.
    unreachable = create_engine(
        "postgresql+psycopg://unused@127.0.0.1:1/unused", connect_args={"connect_timeout": 1}
    )
    warm_up(unreachable)  # no exception
    unreachable.dispose()


def test_a_failing_close_does_not_stop_the_others(
    monkeypatch: pytest.MonkeyPatch, signing_key: SigningKey
) -> None:
    owned = Tracked(monkeypatch)

    def broken_dispose() -> None:
        raise RuntimeError("pool already gone")

    monkeypatch.setattr(owned.engine, "dispose", broken_dispose)
    monkeypatch.setattr(main, "create_db_engine", lambda _settings: owned.engine)
    monkeypatch.setattr(main, "ExpoPushClient", lambda **_kwargs: owned.push)
    app = main.create_app(_settings(), token_verifier=_verifier(signing_key))
    with TestClient(app):
        pass
    assert owned.closed == ["push"]
