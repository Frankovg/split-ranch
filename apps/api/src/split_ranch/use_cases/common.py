"""Helpers shared by use cases: authorisation, versions, history."""

from collections.abc import Callable
from typing import Any
from uuid import UUID

from sqlalchemy.orm import Session

from split_ranch.core.actor import GroupActor
from split_ranch.core.errors import (
    Conflict,
    Forbidden,
    NotFound,
    PreconditionFailed,
    PreconditionRequired,
)
from split_ranch.models import Group, History
from split_ranch.repositories import groups as grepo


def require_admin(actor: GroupActor) -> None:
    if not actor.is_admin:
        raise Forbidden("Only the group admin can do this")


def current_group(session: Session, actor: GroupActor) -> Group:
    """The actor's live group, without a lock.

    `api.deps.get_group_actor` loads the group together with the membership (and keeps it
    referenced in `session.info`), so this is an identity-map hit (no query) inside a
    request. Outside one it simply loads the row.
    """
    group = session.get(Group, actor.group_id)
    if group is None or group.deleted_at is not None:
        raise NotFound("Group not found")
    return group


def lock_group_for_balance_write(session: Session, group_id: UUID) -> Group:
    """Take the group row FOR SHARE before validating members of a balance write.

    Leaving, removing a member and deleting the group hold the same row FOR UPDATE while
    they check the balance, so an expense or payment cannot slip in between that check and
    the member's departure: it waits, then sees the member as left (or the group as
    deleted, re-checked by PostgreSQL after the wait). Concurrent writes only share it.
    Returns the group, refreshed by the locking read.
    """
    group = grepo.get_group(session, group_id, for_share=True)
    if group is None:
        raise NotFound("Group not found")
    return group


def require_unlocked(group: Group) -> None:
    """Refuse expense and payment writes while the group is locked (frozen on purpose)."""
    if group.locked:
        raise Conflict("The group is locked: unlock it in its settings first", code="group_locked")


def check_version(
    expected: int | None,
    current: int,
    *,
    current_body: Callable[[], Any] | None = None,
    required: bool = True,
) -> None:
    """Optimistic locking: compare the If-Match version with the stored one.

    `current_body` builds the resource sent back with a 412; it runs only on a mismatch,
    so a matching version costs no extra query.
    """
    if expected is None:
        if required:
            raise PreconditionRequired("If-Match header with the current version is required")
        return
    if expected != current:
        raise PreconditionFailed(
            f"Resource is at version {current}, not {expected}",
            extra={"current": current_body()} if current_body is not None else None,
            headers={"ETag": f'"{current}"'},
        )


def audit(
    session: Session,
    *,
    group_id: UUID,
    entity: str,
    entity_id: UUID,
    actor_user_id: UUID | None,
    action: str,
    diff: dict[str, Any],
    reason: str | None = None,
) -> None:
    """Record a group event (group, member, category, rule, payment...) in `history`."""
    session.add(
        History(
            group_id=group_id,
            entity=entity,
            entity_id=entity_id,
            actor_user_id=actor_user_id,
            action=action,
            reason=reason,
            after=diff,
        )
    )
