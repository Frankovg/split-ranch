"""Per-request database counters for the access log: statements, time and checkouts.

The request middleware starts a `QueryStats` in a context variable; engine events add to
it. Sync endpoints and dependencies run in worker threads with a copy of the request's
context, which still points at the same `QueryStats` object, so their queries count.

`statements` counts what goes through a cursor (SAVEPOINT included). The implicit BEGIN,
COMMIT and the pool's pre-ping do not go through one: `checkouts` stands for the pings,
one per connection checkout.
"""

import time
from contextvars import ContextVar
from dataclasses import dataclass
from typing import Any

from sqlalchemy import Engine, event


@dataclass
class QueryStats:
    statements: int = 0
    checkouts: int = 0
    seconds: float = 0.0

    def log_fields(self) -> dict[str, float]:
        return {
            "db_statements": self.statements,
            "db_checkouts": self.checkouts,
            "db_ms": round(self.seconds * 1000, 1),
        }


_current: ContextVar[QueryStats | None] = ContextVar("db_query_stats", default=None)
_STARTED_AT = "query_stats_started_at"


def start_request_stats() -> QueryStats:
    """Counters for the current request (and the threads it starts from now on)."""
    stats = QueryStats()
    _current.set(stats)
    return stats


def _before_cursor_execute(conn: Any, *_args: Any) -> None:
    # Statements on one connection run one after another: a single slot is enough.
    conn.info[_STARTED_AT] = time.perf_counter()


def _after_cursor_execute(conn: Any, *_args: Any) -> None:
    stats = _current.get()
    started_at = conn.info.pop(_STARTED_AT, None)
    if stats is not None and started_at is not None:
        stats.statements += 1
        stats.seconds += time.perf_counter() - started_at


def _checkout(*_args: Any) -> None:
    stats = _current.get()
    if stats is not None:
        stats.checkouts += 1


def track_queries(engine: Engine) -> None:
    """Install the counters on `engine` once (tests share one engine across apps)."""
    if event.contains(engine, "after_cursor_execute", _after_cursor_execute):
        return
    event.listen(engine, "before_cursor_execute", _before_cursor_execute)
    event.listen(engine, "after_cursor_execute", _after_cursor_execute)
    event.listen(engine, "checkout", _checkout)
