"""Group option: lock the group so nobody changes expenses or payments by accident.

Adds `groups.locked` (default false, today's behaviour). A locked group can still be read,
but the API refuses to create, edit or delete expenses and to record, confirm, dispute or
cancel payments (`409 group_locked`) until a member unlocks it.

Compatible with the running release: a new column with a server default, which the old
code never reads or writes.

Revision ID: 0015
Revises: 0014
Create Date: 2026-12-02 12:00:00+00:00
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0015"
down_revision: str | Sequence[str] | None = "0014"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column(
        "groups",
        sa.Column("locked", sa.Boolean(), server_default=sa.text("false"), nullable=False),
        schema="app",
    )


def downgrade() -> None:
    op.drop_column("groups", "locked", schema="app")
