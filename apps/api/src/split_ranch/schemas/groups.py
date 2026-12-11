"""Users, groups, members, invitation code and categories."""

from datetime import datetime
from typing import Literal

from pydantic import Field

from split_ranch.schemas.common import CostType, Id, NonBlank, ReadModel, StrictModel
from split_ranch.schemas.notifications import NotificationPrefs, NotificationPrefsUpdate
from split_ranch.schemas.sheets import SheetsRead

Role = Literal["admin", "member"]


# ------------------------------------------------------------------ users


class MembershipRead(ReadModel):
    group_id: Id
    group_name: str
    member_id: Id
    role: str
    status: str


class UserRead(ReadModel):
    id: Id
    email: str | None
    display_name: str | None
    avatar_url: str | None
    locale: str


class MeRead(UserRead):
    memberships: list[MembershipRead]
    notifications: NotificationPrefs


class MeUpdate(StrictModel):
    display_name: NonBlank | None = Field(default=None, max_length=80)
    locale: str | None = Field(default=None, pattern=r"^[a-z]{2}(-[A-Z]{2})?$")
    notifications: NotificationPrefsUpdate | None = None


class MeDeleteIn(StrictModel):
    # Typed by the client to make an accidental call impossible.
    confirm: Literal["DELETE"]


# ------------------------------------------------------------- groups


class GroupCreate(StrictModel):
    name: NonBlank = Field(max_length=80)
    timezone: str = Field(default="Europe/Madrid", max_length=64)


class GroupUpdate(StrictModel):
    name: NonBlank | None = Field(default=None, max_length=80)
    timezone: str | None = Field(default=None, max_length=64)
    # False: payments the debtor records count at once, without the receiver confirming.
    require_payment_confirmation: bool | None = None
    # True: nobody can add, edit or delete expenses or record or answer payments.
    locked: bool | None = None


class MemberRead(ReadModel):
    id: Id
    user_id: Id
    display_name: str | None
    # The user deleted their account: no name any more, shown as "Former member".
    account_deleted: bool
    role: str
    status: str
    sort_key: int
    joined_at: datetime
    left_at: datetime | None


class GroupRead(ReadModel):
    id: Id
    name: str
    timezone: str
    require_payment_confirmation: bool
    locked: bool
    created_at: datetime
    members: list[MemberRead]
    my_member_id: Id
    my_role: str
    # The group's Google spreadsheet; null while not connected.
    sheets: SheetsRead | None


class GroupDeleteIn(StrictModel):
    # The admin types the group's name to confirm.
    confirm_name: NonBlank = Field(max_length=80)


# ------------------------------------------------------------ invitations


class InvitationRead(ReadModel):
    """The group's join code (one per group, valid 7 days), typed by hand by the invitee."""

    code: str
    expires_at: datetime


class InvitationPreview(ReadModel):
    group_name: str
    member_count: int
    expires_at: datetime


# ------------------------------------------------------------- categories


class CategoryCreate(StrictModel):
    name: NonBlank = Field(max_length=40)
    icon: str | None = Field(default=None, max_length=40)
    color: str | None = Field(default=None, pattern=r"^#[0-9A-Fa-f]{6}$")
    sort_key: int | None = Field(default=None, ge=0, le=10_000)
    cost_type: CostType = "variable"


class CategoryUpdate(StrictModel):
    name: NonBlank | None = Field(default=None, max_length=40)
    icon: str | None = Field(default=None, max_length=40)
    color: str | None = Field(default=None, pattern=r"^#[0-9A-Fa-f]{6}$")
    sort_key: int | None = Field(default=None, ge=0, le=10_000)
    # Default categories too: a group can make e.g. Groceries a fixed cost.
    cost_type: CostType | None = None
    # Hidden categories are not offered for new expenses; defaults can be hidden too.
    hidden: bool | None = None


class CategoryRead(ReadModel):
    id: Id
    name: str
    icon: str | None
    color: str | None
    is_default: bool
    sort_key: int
    cost_type: CostType
    hidden: bool
    archived_at: datetime | None


# ------------------------------------------------------- category presets


class CategoryPresetCreate(StrictModel):
    """New expenses whose description contains `keyword` get `category_id`."""

    keyword: NonBlank = Field(max_length=40)
    category_id: Id


class CategoryPresetRead(ReadModel):
    id: Id
    keyword: str
    category_id: Id
    created_at: datetime
