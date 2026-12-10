"""Fixed and variable costs: `categories.cost_type`.

Each category is a fixed or a variable cost (a label for the monthly totals written to
Google Sheets, docs/06; it changes no split or balance): every expense counts as the type
of its category. Existing custom categories become `variable`; the default Insurance and
Rent and Services categories become `fixed`, the other defaults `variable`.

Compatible with the running release: a new column with a server default, which the old
code never reads or writes.

Revision ID: 0016
Revises: 0015
Create Date: 2026-12-10 12:00:00+00:00
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0016"
down_revision: str | Sequence[str] | None = "0015"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

# Frozen copies of models.groups.COST_TYPES and use_cases.groups.FIXED_COST_ICONS.
COST_TYPES = ("fixed", "variable")
FIXED_COST_ICONS = ("shield", "home")


def _quoted(values: Sequence[str]) -> str:
    return ", ".join(f"'{v}'" for v in values)


def upgrade() -> None:
    op.add_column(
        "categories",
        sa.Column("cost_type", sa.String(8), server_default="variable", nullable=False),
        schema="app",
    )
    op.create_check_constraint(
        op.f("ck_categories_cost_type"),
        "categories",
        f"cost_type IN ({_quoted(COST_TYPES)})",
        schema="app",
    )
    op.get_bind().execute(
        sa.text(
            "UPDATE app.categories SET cost_type = 'fixed' WHERE is_default AND icon IN :icons"
        ).bindparams(sa.bindparam("icons", expanding=True)),
        {"icons": list(FIXED_COST_ICONS)},
    )


def downgrade() -> None:
    op.drop_constraint(op.f("ck_categories_cost_type"), "categories", type_="check", schema="app")
    op.drop_column("categories", "cost_type", schema="app")
