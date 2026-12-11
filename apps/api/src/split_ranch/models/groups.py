"""Groups, members and categories. Split rules are JSON on groups/categories."""

from datetime import datetime
from typing import Any
from uuid import UUID

from sqlalchemy import (
    Boolean,
    CheckConstraint,
    DateTime,
    ForeignKey,
    ForeignKeyConstraint,
    Index,
    Integer,
    String,
    Text,
    UniqueConstraint,
    func,
    text,
)
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import Mapped, mapped_column

from split_ranch.models.base import Base, created_at_col, in_check, updated_at_col, uuid_pk

SPLIT_TYPES = ("equal", "weights", "percentages", "exact", "single", "personal")

# Whether a category's expenses are fixed or variable costs: a label for the monthly
# totals (Google Sheets), not part of the split or the balance.
COST_TYPES = ("fixed", "variable")

# A split rule is stored as the API's `SplitSpec` JSON, e.g.
# {"split_type": "weights", "shares": [{"member_id": "...", "weight": 60}, ...]}.
DEFAULT_SPLIT_RULE: dict[str, Any] = {"split_type": "equal"}


class Group(Base):
    __tablename__ = "groups"
    __table_args__ = (
        CheckConstraint("char_length(name) BETWEEN 1 AND 80", name="name_length"),
        CheckConstraint(
            "invite_code IS NULL OR char_length(invite_code) = 8", name="invite_code_length"
        ),
        CheckConstraint(
            "(sheets_spreadsheet_id IS NULL) = (sheets_owner_user_id IS NULL)",
            name="sheets_owner",
        ),
    )

    id: Mapped[UUID] = uuid_pk()
    name: Mapped[str] = mapped_column(String(80))
    timezone: Mapped[str] = mapped_column(
        String(64), server_default="Europe/Madrid", default="Europe/Madrid"
    )
    created_by: Mapped[UUID] = mapped_column(ForeignKey("users.id"))
    # The group's split rule when no category rule applies.
    split_rule: Mapped[dict[str, Any]] = mapped_column(
        JSONB,
        server_default=text("""'{"split_type": "equal"}'::jsonb"""),
        default=lambda: dict(DEFAULT_SPLIT_RULE),
    )
    # True: a payment the debtor records waits as `sent` until the receiver confirms it.
    # False: it is created `confirmed` straight away (the group trusts each other).
    require_payment_confirmation: Mapped[bool] = mapped_column(
        Boolean, server_default=text("true"), default=True
    )
    # True: the group is frozen. Everyone can still see it, but nobody can add, edit or
    # delete expenses or record or answer payments until a member unlocks it.
    locked: Mapped[bool] = mapped_column(Boolean, server_default=text("false"), default=False)
    # One shareable join code per group (regenerated when it expires or is revoked).
    invite_code: Mapped[str | None] = mapped_column(String(8), unique=True)
    invite_expires_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    # Google Sheets (docs/06): the group's spreadsheet and who created it (it lives in
    # their Drive); both NULL while not connected. Then the last update's outcome: time of
    # the last success and code of the last error (NULL after a success).
    sheets_spreadsheet_id: Mapped[str | None] = mapped_column(Text)
    sheets_owner_user_id: Mapped[UUID | None] = mapped_column(ForeignKey("users.id"))
    sheets_synced_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    sheets_error: Mapped[str | None] = mapped_column(String(40))
    created_at: Mapped[datetime] = created_at_col()
    updated_at: Mapped[datetime] = updated_at_col()
    deleted_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))


class GroupMember(Base):
    """Expenses reference `member_id`, not `user_id`, so history survives leaving."""

    __tablename__ = "group_members"
    __table_args__ = (
        UniqueConstraint("group_id", "user_id"),
        UniqueConstraint("id", "group_id"),
        CheckConstraint(in_check("role", ("admin", "member")), name="role"),
        CheckConstraint(in_check("status", ("active", "left")), name="status"),
        CheckConstraint("left_at IS NULL OR left_at >= joined_at", name="left_after_joined"),
        Index(
            "ix_group_members_active",
            "group_id",
            postgresql_where=text("status <> 'left'"),
        ),
        # Exactly one admin among the active members (the role passes on when they leave).
        Index(
            "uq_group_members_one_admin",
            "group_id",
            unique=True,
            postgresql_where=text("role = 'admin' AND status = 'active'"),
        ),
    )

    id: Mapped[UUID] = uuid_pk()
    group_id: Mapped[UUID] = mapped_column(ForeignKey("groups.id", ondelete="CASCADE"))
    user_id: Mapped[UUID] = mapped_column(ForeignKey("users.id"), index=True)
    role: Mapped[str] = mapped_column(String(16), server_default="member", default="member")
    status: Mapped[str] = mapped_column(String(16), server_default="active", default="active")
    sort_key: Mapped[int] = mapped_column(Integer, server_default="0", default=0)
    # When the member (last) joined and left; NULL `left_at` = still a member.
    joined_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    left_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    created_at: Mapped[datetime] = created_at_col()
    updated_at: Mapped[datetime] = updated_at_col()


class Category(Base):
    __tablename__ = "categories"
    __table_args__ = (
        UniqueConstraint("id", "group_id"),
        CheckConstraint("char_length(name) BETWEEN 1 AND 40", name="name_length"),
        CheckConstraint(in_check("cost_type", COST_TYPES), name="cost_type"),
        Index(
            "uq_categories_group_name",
            "group_id",
            func.lower(text("name")),
            unique=True,
            postgresql_where=text("archived_at IS NULL"),
        ),
    )

    id: Mapped[UUID] = uuid_pk()
    group_id: Mapped[UUID] = mapped_column(ForeignKey("groups.id", ondelete="CASCADE"))
    name: Mapped[str] = mapped_column(String(40))
    icon: Mapped[str | None] = mapped_column(String(40))
    color: Mapped[str | None] = mapped_column(String(16))
    is_default: Mapped[bool] = mapped_column(Boolean, server_default=text("false"), default=False)
    archived_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    sort_key: Mapped[int] = mapped_column(Integer, server_default="0", default=0)
    # Overrides the group rule for this category's expenses (NULL = no override).
    split_rule: Mapped[dict[str, Any] | None] = mapped_column(JSONB)
    # Fixed or variable cost (`COST_TYPES`): the monthly totals add each expense to the
    # type of its category. A default category keeps the type it was created with.
    cost_type: Mapped[str] = mapped_column(String(8), server_default="variable", default="variable")
    # Hidden = not offered for new expenses (defaults too). Expenses keep it, lists still
    # show it and totals still count it; unlike archiving it can be undone.
    hidden: Mapped[bool] = mapped_column(Boolean, server_default=text("false"), default=False)
    created_at: Mapped[datetime] = created_at_col()
    updated_at: Mapped[datetime] = updated_at_col()


class CategoryPreset(Base):
    """A keyword that picks a category for new expenses whose description contains it.

    Each group sets its own (none by default); the app does the matching while the
    expense is typed, the API only stores the list.
    """

    __tablename__ = "category_presets"
    __table_args__ = (
        ForeignKeyConstraint(
            ["category_id", "group_id"],
            ["categories.id", "categories.group_id"],
            ondelete="CASCADE",
        ),
        CheckConstraint("char_length(keyword) BETWEEN 1 AND 40", name="keyword_length"),
        Index(
            "uq_category_presets_group_keyword",
            "group_id",
            func.lower(text("keyword")),
            unique=True,
        ),
    )

    id: Mapped[UUID] = uuid_pk()
    group_id: Mapped[UUID] = mapped_column(ForeignKey("groups.id", ondelete="CASCADE"))
    category_id: Mapped[UUID] = mapped_column()
    keyword: Mapped[str] = mapped_column(String(40))
    created_at: Mapped[datetime] = created_at_col()


__all__ = [
    "COST_TYPES",
    "DEFAULT_SPLIT_RULE",
    "SPLIT_TYPES",
    "Category",
    "CategoryPreset",
    "Group",
    "GroupMember",
]
