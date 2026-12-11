"""Hidden categories: `categories.hidden`.

A group can hide a category (a default or a custom one) so the app stops offering it for
new expenses. Unlike archiving it is reversible and changes nothing else: expenses keep
it, lists still show it, totals still count it.

Compatible with the running release: a new column with a server default, which the old
code never reads or writes.

Revision ID: 0018
Revises: 0017
Create Date: 2026-12-11 14:00:00+00:00
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0018"
down_revision: str | Sequence[str] | None = "0017"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column(
        "categories",
        sa.Column("hidden", sa.Boolean(), server_default=sa.text("false"), nullable=False),
        schema="app",
    )


def downgrade() -> None:
    op.drop_column("categories", "hidden", schema="app")
