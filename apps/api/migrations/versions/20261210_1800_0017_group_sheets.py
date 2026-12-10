"""Google Sheets link of a group: `groups.sheets_*`.

One spreadsheet per group (docs/06): its id, who created it (the file lives in their
Drive), and the outcome of the last update (time of the last success, code of the last
error). All NULL while the group has no spreadsheet.

Compatible with the running release: nullable columns the old code never reads or writes.

Revision ID: 0017
Revises: 0016
Create Date: 2026-12-10 18:00:00+00:00
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0017"
down_revision: str | Sequence[str] | None = "0016"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column(
        "groups", sa.Column("sheets_spreadsheet_id", sa.Text(), nullable=True), schema="app"
    )
    op.add_column(
        "groups",
        sa.Column("sheets_owner_user_id", sa.Uuid(), nullable=True),
        schema="app",
    )
    op.add_column(
        "groups",
        sa.Column("sheets_synced_at", sa.DateTime(timezone=True), nullable=True),
        schema="app",
    )
    op.add_column("groups", sa.Column("sheets_error", sa.String(40), nullable=True), schema="app")
    op.create_foreign_key(
        op.f("fk_groups_sheets_owner_user_id_users"),
        "groups",
        "users",
        ["sheets_owner_user_id"],
        ["id"],
        source_schema="app",
        referent_schema="app",
    )
    op.create_check_constraint(
        op.f("ck_groups_sheets_owner"),
        "groups",
        "(sheets_spreadsheet_id IS NULL) = (sheets_owner_user_id IS NULL)",
        schema="app",
    )


def downgrade() -> None:
    op.drop_constraint(op.f("ck_groups_sheets_owner"), "groups", type_="check", schema="app")
    op.drop_constraint(
        op.f("fk_groups_sheets_owner_user_id_users"), "groups", type_="foreignkey", schema="app"
    )
    for column in (
        "sheets_error",
        "sheets_synced_at",
        "sheets_owner_user_id",
        "sheets_spreadsheet_id",
    ):
        op.drop_column("groups", column, schema="app")
