"""Declarative base: every table lives in the private `app` schema."""

from datetime import datetime
from typing import Any
from uuid import UUID

from sqlalchemy import DateTime, FetchedValue, MetaData, func
from sqlalchemy.orm import DeclarativeBase, Mapped, mapped_column

from split_ranch.core.ids import uuid7

SCHEMA = "app"

NAMING_CONVENTION = {
    "ix": "ix_%(table_name)s_%(column_0_N_name)s",
    "uq": "uq_%(table_name)s_%(column_0_N_name)s",
    "ck": "ck_%(table_name)s_%(constraint_name)s",
    "fk": "fk_%(table_name)s_%(column_0_N_name)s_%(referred_table_name)s",
    "pk": "pk_%(table_name)s",
}


class Base(DeclarativeBase):
    metadata = MetaData(schema=SCHEMA, naming_convention=NAMING_CONVENTION)
    # Fetch server-generated values (`updated_at` after an UPDATE included) with RETURNING
    # in the same statement. The default ("auto") only does it for INSERT and leaves them
    # expired, so reading the row after an UPDATE costs one more query, after the commit
    # even a new transaction.
    __mapper_args__: Any = {"eager_defaults": True}


def uuid_pk() -> Mapped[UUID]:
    return mapped_column(primary_key=True, default=uuid7)


def created_at_col() -> Mapped[datetime]:
    return mapped_column(DateTime(timezone=True), server_default=func.now(), nullable=False)


def updated_at_col() -> Mapped[datetime]:
    # `server_onupdate=FetchedValue()` (no DDL) is what makes `eager_defaults` return the
    # value set by the client-side `onupdate` expression.
    return mapped_column(
        DateTime(timezone=True),
        server_default=func.now(),
        onupdate=func.now(),
        server_onupdate=FetchedValue(),
        nullable=False,
    )


def in_check(column: str, values: tuple[str, ...]) -> str:
    """SQL text for `column IN ('a', 'b')` used by CHECK constraints."""
    quoted = ", ".join(f"'{v}'" for v in values)
    return f"{column} IN ({quoted})"
