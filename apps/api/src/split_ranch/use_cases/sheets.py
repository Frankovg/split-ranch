"""Google Sheets: connect, disconnect and update a group's spreadsheet (docs/06).

An update reads the group's data, ends the transaction (Google calls take seconds), reads
the file's layout, writes everything in one `batchUpdate`, then makes the file's editors
match the active members (shares with new ones, unshares members who left). Its outcome
(time of the last success, or an error code) is stored on the group. Updates of one group
never overlap: one that starts while another runs for the same group is skipped.
"""

import threading
from collections.abc import Callable, Iterator, Sequence
from contextlib import contextmanager
from typing import Protocol
from uuid import UUID
from zoneinfo import ZoneInfo

import sentry_sdk
import structlog
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from split_ranch.core import clock
from split_ranch.core.actor import GroupActor
from split_ranch.core.errors import (
    AppError,
    Conflict,
    Forbidden,
    NotFound,
    ServiceUnavailable,
    Unprocessable,
)
from split_ranch.integrations.google_sheets import (
    GoogleApiError,
    InvalidGoogleToken,
    SheetsGateway,
)
from split_ranch.models import Category, Expense, Group, GroupMember, User
from split_ranch.repositories import groups as repo
from split_ranch.schemas.sheets import SheetsConnect, SheetsError, SheetsRead
from split_ranch.use_cases.common import audit, current_group
from split_ranch.use_cases.groups import sheets_read
from split_ranch.use_cases.sheets_layout import (
    README_SHEET,
    README_TITLE,
    CategoryInfo,
    GroupData,
    MemberInfo,
    plan_update,
    render_workbook,
)

log = structlog.get_logger(__name__)

SPREADSHEET_LOCALE = "es_ES"
UNNAMED_MEMBER = "Miembro"
# The app's Spanish `group.formerMember`.
FORMER_MEMBER = "Exmiembro"


class SheetsScheduler(Protocol):
    """Runs a group's update after the response (payments, members joining or leaving)."""

    def schedule_sync(self, group_id: UUID) -> None: ...


class NullSheetsScheduler:
    def schedule_sync(self, group_id: UUID) -> None:
        return None


def _gateway(gateway: SheetsGateway | None) -> SheetsGateway:
    if gateway is None:
        raise ServiceUnavailable("Google Sheets is not configured", code="sheets_unavailable")
    return gateway


# ------------------------------------------------------------ one at a time

_running: set[UUID] = set()
_running_lock = threading.Lock()


@contextmanager
def _sync_slot(group_id: UUID) -> Iterator[bool]:
    """True when this update may run; False while another one runs for the group."""
    with _running_lock:
        if group_id in _running:
            acquired = False
        else:
            _running.add(group_id)
            acquired = True
    try:
        yield acquired
    finally:
        if acquired:
            with _running_lock:
                _running.discard(group_id)


# ------------------------------------------------------------ group data


def _member_name(user: User) -> str:
    if user.deleted_at is not None:
        return FORMER_MEMBER
    return user.display_name or UNNAMED_MEMBER


def _group_data(
    session: Session, group: Group, members: Sequence[tuple[GroupMember, User]]
) -> GroupData:
    categories = session.scalars(
        select(Category)
        .where(Category.group_id == group.id)
        .order_by(Category.is_default.desc(), Category.sort_key, Category.created_at)
    ).all()
    month = func.to_char(Expense.expense_date, "YYYY-MM")
    rows = session.execute(
        select(month, Expense.category_id, func.sum(Expense.amount_cents))
        .where(
            Expense.group_id == group.id,
            Expense.deleted_at.is_(None),
            Expense.split_type != "personal",
        )
        .group_by(month, Expense.category_id)
    ).all()
    now = clock.now().astimezone(ZoneInfo(group.timezone))
    return GroupData(
        name=group.name,
        categories=[
            CategoryInfo(
                id=c.id,
                name=c.name,
                icon=c.icon,
                is_default=c.is_default,
                cost_type=c.cost_type,
                sort_key=c.sort_key,
                archived=c.archived_at is not None,
            )
            for c in categories
        ],
        members=[
            MemberInfo(id=m.id, name=_member_name(u), active=m.status == "active")
            for m, u in members
        ],
        totals={(str(m), cat): int(cents) for m, cat, cents in rows},
        current_month=f"{now.year:04d}-{now.month:02d}",
        updated_at_text=f"{now:%d/%m/%Y %H:%M}",
    )


def _emails(members: Sequence[tuple[GroupMember, User]]) -> tuple[set[str], set[str]]:
    """Google emails of the active members, and of members who left."""
    active: set[str] = set()
    left: set[str] = set()
    for m, u in members:
        if u.email and u.deleted_at is None:
            (active if m.status == "active" else left).add(u.email.casefold())
    return active, left - active


# ------------------------------------------------------------ update


def _reconcile_editors(
    gateway: SheetsGateway, file_id: str, active: set[str], left: set[str]
) -> None:
    permissions = gateway.list_permissions(file_id)
    shared = {p.email.casefold(): p for p in permissions if p.email}
    for email in sorted(active - shared.keys()):
        gateway.share(file_id, email, notify=True)
    for email in sorted(left & shared.keys()):
        permission = shared[email]
        if permission.role != "owner":
            gateway.delete_permission(file_id, permission.permission_id)


def _error_code(exc: GoogleApiError) -> SheetsError:
    return "access_lost" if exc.access_lost else "google_error"


def _report(event: str, group_id: UUID, exc: GoogleApiError) -> None:
    log.warning(event, group_id=str(group_id), status=exc.status, error=exc.message)
    sentry_sdk.capture_exception(exc)


def sync_group(session: Session, gateway: SheetsGateway, group_id: UUID) -> SheetsRead | None:
    """Writes the group's spreadsheet and stores the outcome. Returns the new status, or
    None when the group has no spreadsheet or another update of it is running."""
    with _sync_slot(group_id) as acquired:
        if not acquired:
            return None
        group = repo.get_group(session, group_id)
        if group is None or group.sheets_spreadsheet_id is None:
            session.commit()
            return None
        file_id = group.sheets_spreadsheet_id
        members = repo.list_members_with_users(session, group_id)
        data = _group_data(session, group, members)
        active, left = _emails(members)
        # No transaction stays open while Google works.
        session.commit()

        error: SheetsError | None = None
        wrote = False
        try:
            layout = gateway.read_layout(file_id)
            gateway.batch_update(file_id, plan_update(render_workbook(data), layout))
            wrote = True
            _reconcile_editors(gateway, file_id, active, left)
        except GoogleApiError as exc:
            error = "share_failed" if wrote else _error_code(exc)
            _report("sheets_sync_failed", group_id, exc)

        group = repo.get_group(session, group_id, for_update=True)
        if group is None or group.sheets_spreadsheet_id != file_id:
            # Disconnected (or reconnected to another file) meanwhile.
            session.commit()
            return None
        if wrote:
            group.sheets_synced_at = clock.now()
        group.sheets_error = error
        session.flush()
        result = sheets_read(group, members)
        session.commit()
        return result


def sync_safely(
    session_factory: Callable[[], Session], gateway: SheetsGateway, group_id: UUID
) -> None:
    """Background entry point: its own session, and errors are only reported."""
    try:
        with session_factory() as session:
            sync_group(session, gateway, group_id)
    except Exception as exc:
        log.exception("sheets_background_sync_failed", group_id=str(group_id))
        sentry_sdk.capture_exception(exc)


def sync_now(session: Session, actor: GroupActor, gateway: SheetsGateway | None) -> SheetsRead:
    """The "Update Google Sheets" button: runs inside the request."""
    google = _gateway(gateway)
    group = current_group(session, actor)
    if group.sheets_spreadsheet_id is None:
        raise Conflict("The group has no Google spreadsheet", code="sheets_not_connected")
    result = sync_group(session, google, actor.group_id)
    if result is None:
        raise Conflict("The spreadsheet is being updated already", code="sheets_sync_running")
    return result


# ------------------------------------------------------------ connect / disconnect


def connect(
    session: Session, actor: GroupActor, data: SheetsConnect, gateway: SheetsGateway | None
) -> SheetsRead:
    """Creates the spreadsheet in the caller's Drive with their one-time token, shares it
    with the service account and the other members, then writes it for the first time.

    A group whose file was lost (deleted or unshared) may connect again: a new file."""
    google = _gateway(gateway)
    group = current_group(session, actor)
    if group.sheets_spreadsheet_id is not None and group.sheets_error != "access_lost":
        raise Conflict("The group already has a Google spreadsheet", code="sheets_connected")
    user = session.get(User, actor.user_id)
    members = repo.list_members_with_users(session, group.id)
    others = sorted(
        u.email
        for m, u in members
        if m.status == "active" and u.email and u.deleted_at is None and u.id != actor.user_id
    )
    title = f"Splitranch — {group.name}"
    time_zone = group.timezone
    session.commit()

    try:
        info = google.verify_user_token(data.access_token)
    except InvalidGoogleToken as exc:
        log.warning("sheets_token_rejected", group_id=str(actor.group_id), reason=str(exc))
        raise Unprocessable(str(exc), code="google_token_invalid") from exc
    except GoogleApiError as exc:
        raise AppError("Google did not answer", code="google_error", status=502) from exc
    if user is None or user.email is None or info.email.casefold() != user.email.casefold():
        log.warning("sheets_account_mismatch", group_id=str(actor.group_id))
        raise Unprocessable(
            "The Google account is not the one you signed in with", code="google_account_mismatch"
        )

    try:
        file_id = google.create_spreadsheet(
            data.access_token,
            title=title,
            locale=SPREADSHEET_LOCALE,
            time_zone=time_zone,
            readme_title=README_TITLE,
            readme_metadata_key=README_SHEET,
        )
        google.share(
            file_id, google.service_account_email, notify=False, access_token=data.access_token
        )
    except GoogleApiError as exc:
        _report("sheets_connect_failed", actor.group_id, exc)
        raise AppError(
            "Google could not create the spreadsheet", code="google_error", status=502
        ) from exc
    for email in others:
        # Shared by the member, so Google's email comes from them. A failure is retried by
        # the update below, as the service account.
        try:
            google.share(file_id, email, notify=True, access_token=data.access_token)
        except GoogleApiError as exc:
            _report("sheets_share_failed", actor.group_id, exc)

    locked = repo.get_group(session, actor.group_id, for_update=True)
    if locked is None:
        raise NotFound("Group not found")
    group = locked
    if group.sheets_spreadsheet_id is not None and group.sheets_error != "access_lost":
        # Another member connected meanwhile; the file just created stays unused.
        raise Conflict("The group already has a Google spreadsheet", code="sheets_connected")
    group.sheets_spreadsheet_id = file_id
    group.sheets_owner_user_id = actor.user_id
    group.sheets_synced_at = None
    group.sheets_error = None
    audit(
        session,
        group_id=group.id,
        entity="group",
        entity_id=group.id,
        actor_user_id=actor.user_id,
        action="sheets_connect",
        diff={"spreadsheet_id": file_id},
    )
    session.commit()

    result = sync_group(session, google, actor.group_id)
    if result is None:  # pragma: no cover - disconnected within the same second
        raise Conflict("The spreadsheet is being updated already", code="sheets_sync_running")
    return result


def disconnect(session: Session, actor: GroupActor) -> None:
    """Forgets the spreadsheet (the file stays in its owner's Drive). Owner or admin."""
    group = repo.get_group(session, actor.group_id, for_update=True)
    if group is None:
        raise NotFound("Group not found")
    if group.sheets_spreadsheet_id is None:
        raise Conflict("The group has no Google spreadsheet", code="sheets_not_connected")
    if not actor.is_admin and group.sheets_owner_user_id != actor.user_id:
        raise Forbidden("Only the file's owner or the group admin can disconnect it")
    audit(
        session,
        group_id=group.id,
        entity="group",
        entity_id=group.id,
        actor_user_id=actor.user_id,
        action="sheets_disconnect",
        diff={"spreadsheet_id": group.sheets_spreadsheet_id},
    )
    group.sheets_spreadsheet_id = None
    group.sheets_owner_user_id = None
    group.sheets_synced_at = None
    group.sheets_error = None
    session.commit()
