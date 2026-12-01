"""Group option: whether the receiver must confirm a payment the debtor records.

Adds `groups.require_payment_confirmation` (default true, today's behaviour). When a group
turns it off, the API creates the debtor's payments already `confirmed`.

Compatible with the running release: a new column with a server default, which the old
code never reads or writes.

Revision ID: 0014
Revises: 0013
Create Date: 2026-12-01 12:00:00+00:00
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0014"
down_revision: str | Sequence[str] | None = "0013"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column(
        "groups",
        sa.Column(
            "require_payment_confirmation",
            sa.Boolean(),
            server_default=sa.text("true"),
            nullable=False,
        ),
        schema="app",
    )


def downgrade() -> None:
    op.drop_column("groups", "require_payment_confirmation", schema="app")
