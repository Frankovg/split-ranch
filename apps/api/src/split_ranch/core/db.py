"""Database engine and session factory (SQLAlchemy 2.0, psycopg 3, sync)."""

from collections.abc import Iterator

import structlog
from fastapi import Request
from sqlalchemy import Engine, create_engine
from sqlalchemy.orm import Session, sessionmaker

from split_ranch.core.settings import Settings, sqlalchemy_url

log = structlog.get_logger(__name__)

# Seconds to wait for a new database connection (libpq `connect_timeout`): an unreachable
# database fails the request (or the start-up warm-up) instead of hanging on it.
CONNECT_TIMEOUT_SECONDS = 10


def create_db_engine(settings: Settings) -> Engine:
    return create_engine(
        sqlalchemy_url(settings.database_url),
        pool_size=settings.db_pool_size,
        max_overflow=settings.db_max_overflow,
        pool_pre_ping=True,
        connect_args={
            # Supabase transaction pooler does not keep session state: no prepared statements.
            "prepare_threshold": None,
            "connect_timeout": CONNECT_TIMEOUT_SECONDS,
        },
    )


def warm_up(engine: Engine) -> None:
    """Open one pooled connection before the first request; a failure is only logged.

    After a cold start the first request would otherwise also pay for the TCP, TLS and
    pooler handshake with the database.
    """
    try:
        with engine.connect() as conn:
            conn.exec_driver_sql("SELECT 1")
    except Exception as exc:
        # The type only: driver messages can carry the host and user.
        log.warning("db_warmup_failed", error=type(exc).__name__)


def create_session_factory(engine: Engine) -> sessionmaker[Session]:
    return sessionmaker(bind=engine, expire_on_commit=False, autoflush=True)


def get_session(request: Request) -> Iterator[Session]:
    """FastAPI dependency: one session per request.

    Use cases commit explicitly; anything left uncommitted is rolled back here.
    """
    factory: sessionmaker[Session] = request.app.state.session_factory
    session = factory()
    try:
        yield session
    finally:
        session.close()
