"""Expenses: create, preview, read, list, summary, update, delete, revisions.

Any active member can change any expense at any time, unless the group is locked
(`409 group_locked`); every change is a `history` row.
Splits are resolved against the group's active members when they are created, or when an
edit changes `split` or `participants`. Any other edit keeps the stored participants and
inputs (an amount change re-allocates over them), and a rule change never re-splits
existing expenses.

Each write loads what it needs once (the group from its lock, the members, the category,
the stored shares) and works on those in memory: the database is in another region, so
every query is a round trip the request waits for.
"""

from collections.abc import Sequence
from dataclasses import dataclass
from datetime import date, datetime
from typing import Any
from uuid import UUID

from sqlalchemy import delete
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.orm import Session

from split_ranch.core import clock
from split_ranch.core.actor import GroupActor
from split_ranch.core.errors import AppError, Conflict, NotFound, Unprocessable
from split_ranch.core.ids import uuid7
from split_ranch.domain import DomainError
from split_ranch.models import Category, Expense, ExpenseShare, Group, GroupMember, History
from split_ranch.repositories import expenses as erepo
from split_ranch.repositories import groups as grepo
from split_ranch.repositories.expenses import ExpenseFilters
from split_ranch.schemas.expenses import (
    CategoryTotalRead,
    ExpenseCreate,
    ExpenseDeleteIn,
    ExpensePreviewIn,
    ExpenseRead,
    ExpenseUpdate,
    MonthTotalRead,
    PayerTotalRead,
    RevisionRead,
    SplitPreviewRead,
    SummaryRead,
)
from split_ranch.schemas.split import EqualSplit, ShareRead, SplitSpec, spec_from_json
from split_ranch.use_cases.common import (
    check_version,
    current_group,
    lock_group_for_balance_write,
    require_unlocked,
)
from split_ranch.use_cases.notifications import NotificationEvent, Notifier, NullNotifier
from split_ranch.use_cases.pagination import DEFAULT_PAGE, clamp_limit, decode_cursor, encode_cursor
from split_ranch.use_cases.split_resolution import (
    Resolution,
    ResolvedShare,
    resolve_expense_split,
    rule_from_spec,
    spec_from_stored,
)

_NO_NOTIFIER = NullNotifier()


# ---------------------------------------------------------------- helpers


def _active_ids(members: Sequence[GroupMember]) -> list[UUID]:
    """Active members in canonical order: who "everyone" means when a split is resolved."""
    return [m.id for m in members if m.status == "active"]


def _check_payer(members: Sequence[GroupMember], payer_id: UUID) -> None:
    if payer_id not in _active_ids(members):
        raise Unprocessable("Payer is not an active member of this group", code="invalid_payer")


def _load_category(session: Session, group_id: UUID, category_id: UUID | None) -> Category | None:
    """The category, archived or not (an edit keeps the rule of an archived one)."""
    return None if category_id is None else grepo.get_category(session, group_id, category_id)


def _check_category(category_id: UUID | None, category: Category | None) -> None:
    """A category chosen now must exist and not be archived."""
    if category_id is not None and (category is None or category.archived_at is not None):
        raise Unprocessable("Unknown or archived category", code="invalid_category")


def _resolve(
    group: Group,
    members: Sequence[GroupMember],
    category: Category | None,
    *,
    amount_cents: int,
    payer_member_id: UUID,
    split: SplitSpec | None,
    participants: Sequence[UUID] | None,
) -> Resolution:
    category_rule = (
        rule_from_spec(spec_from_json(category.split_rule))
        if category is not None and category.split_rule is not None
        else None
    )
    return resolve_expense_split(
        amount_cents=amount_cents,
        payer_member_id=payer_member_id,
        override=split,
        participants=participants,
        category_rule=category_rule,
        default_rule=rule_from_spec(spec_from_json(group.split_rule)),
        members=_active_ids(members),
        canonical_order=[m.id for m in members],
    )


def _write_shares(
    session: Session, expense: Expense, shares: Sequence[ResolvedShare], *, replace: bool
) -> None:
    """Stage the expense's shares; `replace` first deletes the stored ones (an edit)."""
    if replace:
        session.execute(
            delete(ExpenseShare).where(
                ExpenseShare.group_id == expense.group_id,
                ExpenseShare.expense_id == expense.id,
            )
        )
    session.add_all(
        ExpenseShare(
            expense_id=expense.id,
            group_id=expense.group_id,
            member_id=s.member_id,
            sort_key=i,
            amount_cents=s.amount_cents,
            weight=s.weight,
            basis_points=s.basis_points,
            exact_cents=s.exact_cents,
        )
        for i, s in enumerate(shares)
    )


def _resolved(rows: Sequence[ExpenseShare]) -> list[ResolvedShare]:
    return [
        ResolvedShare(s.member_id, s.amount_cents, s.weight, s.basis_points, s.exact_cents)
        for s in rows
    ]


def _stored_shares(session: Session, expense: Expense) -> list[ResolvedShare]:
    return _resolved(erepo.shares_for(session, expense.group_id, [expense.id]).get(expense.id, []))


def snapshot_json(expense: Expense, shares: Sequence[ResolvedShare]) -> dict[str, Any]:
    """Expense state stored in revisions (shares included)."""
    return {
        "id": str(expense.id),
        "amount_cents": expense.amount_cents,
        "description": expense.description,
        "notes": expense.notes,
        "category_id": str(expense.category_id) if expense.category_id else None,
        "payer_member_id": str(expense.payer_member_id),
        "expense_date": expense.expense_date.isoformat(),
        "split_type": expense.split_type,
        "split_origin": expense.split_origin,
        "participant_mode": expense.participant_mode,
        "rule_fallback": expense.rule_fallback,
        "source": expense.source,
        "deleted_at": expense.deleted_at.isoformat() if expense.deleted_at else None,
        "version": expense.version,
        "shares": [
            {
                "member_id": str(s.member_id),
                "amount_cents": s.amount_cents,
                "weight": s.weight,
                "basis_points": s.basis_points,
                "exact_cents": s.exact_cents,
            }
            for s in shares
        ],
    }


def _revision(
    session: Session,
    expense: Expense,
    action: str,
    actor_user_id: UUID | None,
    before: dict[str, Any] | None,
    shares: Sequence[ResolvedShare],
    reason: str | None = None,
) -> None:
    session.add(
        History(
            group_id=expense.group_id,
            entity="expense",
            entity_id=expense.id,
            version=expense.version,
            action=action,
            actor_user_id=actor_user_id,
            reason=reason,
            before=before,
            after=snapshot_json(expense, shares),
        )
    )


def _shares_read(shares: Sequence[ResolvedShare]) -> list[ShareRead]:
    return [
        ShareRead(
            member_id=s.member_id,
            amount_cents=s.amount_cents,
            weight=s.weight,
            basis_points=s.basis_points,
            exact_cents=s.exact_cents,
        )
        for s in shares
    ]


def to_read(expense: Expense, shares: Sequence[ResolvedShare]) -> ExpenseRead:
    return ExpenseRead(
        id=expense.id,
        group_id=expense.group_id,
        version=expense.version,
        category_id=expense.category_id,
        payer_member_id=expense.payer_member_id,
        amount_cents=expense.amount_cents,
        description=expense.description,
        notes=expense.notes,
        expense_date=expense.expense_date,
        split_type=expense.split_type,
        split_origin=expense.split_origin,
        participant_mode=expense.participant_mode,
        rule_fallback=expense.rule_fallback,
        source=expense.source,
        shares=_shares_read(shares),
        created_by_user_id=expense.created_by_user_id,
        updated_by_user_id=expense.updated_by_user_id,
        created_at=expense.created_at,
        updated_at=expense.updated_at,
        deleted_at=expense.deleted_at,
        can_edit=expense.deleted_at is None,
    )


def _load(
    session: Session, actor: GroupActor, expense_id: UUID, *, for_update: bool = False
) -> Expense:
    expense = erepo.get_expense(session, actor.group_id, expense_id, for_update=for_update)
    if expense is None:
        raise NotFound("Expense not found")
    return expense


def _require_no_left_members(
    expense: Expense, shares: Sequence[ResolvedShare], members: Sequence[GroupMember]
) -> None:
    """D2: a member who left has a zero balance that no edit may change."""
    involved = {expense.payer_member_id} | {s.member_id for s in shares}
    if not involved <= set(_active_ids(members)):
        raise Conflict("This expense involves a member who left the group", code="member_left")


# ----------------------------------------------------------------- create


def preview_split(session: Session, actor: GroupActor, data: ExpensePreviewIn) -> SplitPreviewRead:
    members = grepo.list_members(session, actor.group_id)
    category = _load_category(session, actor.group_id, data.category_id)
    _check_payer(members, data.payer_member_id)
    _check_category(data.category_id, category)
    res = _resolve(
        current_group(session, actor),
        members,
        category,
        amount_cents=data.amount_cents,
        payer_member_id=data.payer_member_id,
        split=data.split,
        participants=data.participants,
    )
    return SplitPreviewRead(
        split_type=res.split_type,
        split_origin=res.split_origin,
        participant_mode=res.participant_mode,
        rule_fallback=res.rule_fallback,
        shares=_shares_read(res.shares),
    )


@dataclass(frozen=True)
class CreateResult:
    status: int
    body: dict[str, Any]
    version: int


def _same_create(
    session: Session,
    actor: GroupActor,
    group: Group,
    existing: Expense,
    stored: Sequence[ResolvedShare],
    data: ExpenseCreate,
) -> bool:
    """A retry must carry the same normalised payload, split included."""
    if not (
        existing.created_by_user_id == actor.user_id
        and existing.deleted_at is None
        and existing.amount_cents == data.amount_cents
        and existing.description == data.description
        and existing.notes == data.notes
        and existing.category_id == data.category_id
        and existing.payer_member_id == data.payer_member_id
        and existing.expense_date == data.expense_date
        and existing.source == data.source
    ):
        return False
    try:
        res = _resolve(
            group,
            grepo.list_members(session, actor.group_id),
            _load_category(session, actor.group_id, data.category_id),
            amount_cents=data.amount_cents,
            payer_member_id=data.payer_member_id,
            split=data.split,
            participants=data.participants,
        )
    except (DomainError, AppError):
        # The retry's split no longer resolves (a member left, a category was archived):
        # it cannot be the same expense. Any other error is a bug and must surface.
        return False
    return res.split_type == existing.split_type and [
        (s.member_id, s.amount_cents) for s in stored
    ] == [(s.member_id, s.amount_cents) for s in res.shares]


def _replay_create(
    session: Session, actor: GroupActor, group: Group, data: ExpenseCreate
) -> CreateResult | None:
    """The stored expense for a retry of the same id (200), or None if there is none yet."""
    if data.id is None:
        return None
    existing = erepo.get_expense(session, actor.group_id, data.id)
    if existing is None:
        return None
    stored = _stored_shares(session, existing)
    if not _same_create(session, actor, group, existing, stored, data):
        raise Conflict("An expense with this id already exists", code="id_conflict")
    return CreateResult(200, to_read(existing, stored).model_dump(mode="json"), existing.version)


def create_expense(
    session: Session,
    actor: GroupActor,
    data: ExpenseCreate,
    *,
    notifier: Notifier = _NO_NOTIFIER,
) -> CreateResult:
    """Create an expense. `source` is a label the client declares (`ai_text` / `ai_voice`
    when the user confirms an assistant proposal, docs/07).

    Idempotent through the client-generated `id`: retrying the same expense returns the
    stored one (200); the same id with a different payload is `409 id_conflict`.
    """
    group = lock_group_for_balance_write(session, actor.group_id)

    if (replay := _replay_create(session, actor, group, data)) is not None:
        return replay
    require_unlocked(group)

    members = grepo.list_members(session, actor.group_id)
    category = _load_category(session, actor.group_id, data.category_id)
    _check_payer(members, data.payer_member_id)
    _check_category(data.category_id, category)
    resolution = _resolve(
        group,
        members,
        category,
        amount_cents=data.amount_cents,
        payer_member_id=data.payer_member_id,
        split=data.split,
        participants=data.participants,
    )
    now = clock.now()
    # ON CONFLICT DO NOTHING instead of a SAVEPOINT around the INSERT: same outcome when a
    # concurrent retry won (or the id is taken in another group), two round trips fewer.
    expense = session.scalars(
        insert(Expense)
        .values(
            id=data.id or uuid7(),
            group_id=actor.group_id,
            category_id=data.category_id,
            payer_member_id=data.payer_member_id,
            amount_cents=data.amount_cents,
            description=data.description,
            notes=data.notes,
            expense_date=data.expense_date,
            split_type=resolution.split_type,
            split_origin=resolution.split_origin,
            participant_mode=resolution.participant_mode,
            rule_fallback=resolution.rule_fallback,
            source=data.source,
            created_by_user_id=actor.user_id,
            updated_by_user_id=actor.user_id,
            version=1,
            # Set here (not by the DB default) so it orders expenses within a day by
            # creation; updated_at is the same instant, or a never-edited expense would
            # look edited (the DB default is the transaction start).
            created_at=now,
            updated_at=now,
        )
        .on_conflict_do_nothing(index_elements=[Expense.id])
        .returning(Expense)
    ).first()
    if expense is None:
        if (replay := _replay_create(session, actor, group, data)) is not None:
            return replay
        # The id is taken in another group: same answer, without saying where.
        raise Conflict("An expense with this id already exists", code="id_conflict")
    _write_shares(session, expense, resolution.shares, replace=False)
    _revision(session, expense, "create", actor.user_id, None, resolution.shares)
    body = to_read(expense, resolution.shares).model_dump(mode="json")
    session.commit()
    # Only a real creation notifies: the idempotent retry above returned already.
    notifier.notify(NotificationEvent("expense_created", actor.group_id, actor.user_id, expense.id))
    return CreateResult(201, body, expense.version)


# ------------------------------------------------------------------ reads


def get_expense(session: Session, actor: GroupActor, expense_id: UUID) -> ExpenseRead:
    expense = _load(session, actor, expense_id)
    return to_read(expense, _stored_shares(session, expense))


def _parse_cursor(data: dict[str, Any]) -> tuple[date, datetime, UUID]:
    return date.fromisoformat(data["d"]), datetime.fromisoformat(data["c"]), UUID(data["i"])


def _check_range(filters: ExpenseFilters) -> None:
    if filters.date_from and filters.date_to and filters.date_from > filters.date_to:
        raise Unprocessable("`from` must not be after `to`")


def list_expenses(
    session: Session,
    actor: GroupActor,
    filters: ExpenseFilters,
    *,
    limit: int = DEFAULT_PAGE,
    cursor: str | None = None,
) -> tuple[list[ExpenseRead], str | None]:
    _check_range(filters)
    limit = clamp_limit(limit)
    rows = erepo.list_expenses(
        session,
        actor.group_id,
        filters,
        limit=limit + 1,
        after=decode_cursor(cursor, _parse_cursor) if cursor else None,
    )
    page = rows[:limit]
    shares = erepo.shares_for(session, actor.group_id, [e.id for e in page])
    items = [to_read(e, _resolved(shares.get(e.id, []))) for e in page]
    next_cursor = None
    if len(rows) > limit:
        last = rows[limit - 1]
        next_cursor = encode_cursor(
            {
                "d": last.expense_date.isoformat(),
                "c": last.created_at.isoformat(),
                "i": str(last.id),
            }
        )
    return items, next_cursor


def get_summary(
    session: Session, actor: GroupActor, filters: ExpenseFilters, *, mine: bool = False
) -> SummaryRead:
    """Group spending, or with `mine` the actor's own share of it (personal expenses too)."""
    _check_range(filters)
    rows = erepo.summary(
        session, actor.group_id, filters, share_member_id=actor.member_id if mine else None
    )
    return SummaryRead(
        count=rows.count,
        total_cents=rows.total_cents,
        by_category=[CategoryTotalRead(category_id=c, total_cents=t) for c, t in rows.by_category],
        by_payer=[PayerTotalRead(member_id=m, total_cents=t) for m, t in rows.by_payer],
        by_month=[
            MonthTotalRead(month=m.strftime("%Y-%m"), total_cents=t) for m, t in rows.by_month
        ],
    )


def list_revisions(session: Session, actor: GroupActor, expense_id: UUID) -> list[RevisionRead]:
    _load(session, actor, expense_id)
    return [
        RevisionRead.model_validate(r) for r in erepo.revisions(session, actor.group_id, expense_id)
    ]


# ----------------------------------------------------------------- update


def _involved_members(
    expense: Expense, before: dict[str, Any], shares: Sequence[ResolvedShare]
) -> frozenset[UUID]:
    """Payer and participants before and after a change: who an edit or deletion affects."""
    members = {expense.payer_member_id, UUID(before["payer_member_id"])}
    members.update(UUID(s["member_id"]) for s in before["shares"])
    members.update(s.member_id for s in shares)
    return frozenset(members)


def _stored_spec(expense: Expense, stored: Sequence[ResolvedShare]) -> SplitSpec:
    """The expense's own split as an explicit spec (keeps its participants and inputs)."""
    if expense.split_type == "equal" and not stored:
        return EqualSplit(split_type="equal")
    return spec_from_stored(expense.split_type, stored)


def update_expense(
    session: Session,
    actor: GroupActor,
    expense_id: UUID,
    data: ExpenseUpdate,
    if_match: int | None,
    *,
    notifier: Notifier = _NO_NOTIFIER,
) -> ExpenseRead:
    group = lock_group_for_balance_write(session, actor.group_id)
    require_unlocked(group)
    expense = _load(session, actor, expense_id, for_update=True)
    if expense.deleted_at is not None:
        raise NotFound("Expense not found")
    stored = _stored_shares(session, expense)
    check_version(if_match, expense.version, current_body=lambda: to_read(expense, stored))
    members = grepo.list_members(session, actor.group_id)
    _require_no_left_members(expense, stored, members)
    fields = data.model_fields_set

    before = snapshot_json(expense, stored)
    amount = data.amount_cents if data.amount_cents is not None else expense.amount_cents
    payer = data.payer_member_id or expense.payer_member_id
    category_id = data.category_id if "category_id" in fields else expense.category_id
    resplit = bool(fields & {"split", "participants"})
    # Same participants and inputs, new amount (or the personal expense's new payer).
    reallocate = not resplit and (
        amount != expense.amount_cents
        or (payer != expense.payer_member_id and expense.split_type == "personal")
    )
    category = (
        _load_category(session, actor.group_id, category_id)
        if "category_id" in fields or resplit or reallocate
        else None
    )
    if "payer_member_id" in fields:
        _check_payer(members, payer)
    if "category_id" in fields:
        _check_category(category_id, category)

    resolution: Resolution | None = None
    if resplit:
        # An explicit re-split: today's rules and active members.
        resolution = _resolve(
            group,
            members,
            category,
            amount_cents=amount,
            payer_member_id=payer,
            split=data.split,
            participants=data.participants,
        )
    elif reallocate:
        resolution = _resolve(
            group,
            members,
            category,
            amount_cents=amount,
            payer_member_id=payer,
            split=_stored_spec(expense, stored),
            participants=None,
        )
        resolution.split_origin = expense.split_origin
        resolution.participant_mode = expense.participant_mode
        resolution.rule_fallback = expense.rule_fallback

    shares: Sequence[ResolvedShare] = stored
    if resolution is not None:
        # The DELETE runs now, before the expense has pending changes to autoflush: the
        # UPDATE below is a single statement.
        _write_shares(session, expense, resolution.shares, replace=True)
        shares = resolution.shares
        expense.split_type = resolution.split_type
        expense.split_origin = resolution.split_origin
        expense.participant_mode = resolution.participant_mode
        expense.rule_fallback = resolution.rule_fallback
    expense.amount_cents = amount
    expense.payer_member_id = payer
    expense.category_id = category_id
    expense.expense_date = data.expense_date or expense.expense_date
    if data.description is not None:
        expense.description = data.description
    if "notes" in fields:
        expense.notes = data.notes
    expense.version += 1
    expense.updated_by_user_id = actor.user_id
    session.flush()  # the UPDATE returns the new updated_at (eager_defaults)
    _revision(session, expense, "update", actor.user_id, before, shares)
    # Built before the commit: a read afterwards would open a new transaction that stays
    # open until the session closes, after the response and its push.
    involved = _involved_members(expense, before, shares)
    result = to_read(expense, shares)
    session.commit()
    notifier.notify(
        NotificationEvent("expense_updated", actor.group_id, actor.user_id, expense.id, involved)
    )
    return result


def delete_expense(
    session: Session,
    actor: GroupActor,
    expense_id: UUID,
    data: ExpenseDeleteIn,
    if_match: int | None,
    *,
    notifier: Notifier = _NO_NOTIFIER,
) -> None:
    group = lock_group_for_balance_write(session, actor.group_id)
    expense = _load(session, actor, expense_id, for_update=True)
    if expense.deleted_at is not None:
        return
    require_unlocked(group)
    stored = _stored_shares(session, expense)
    check_version(if_match, expense.version, current_body=lambda: to_read(expense, stored))
    _require_no_left_members(expense, stored, grepo.list_members(session, actor.group_id))
    before = snapshot_json(expense, stored)
    expense.deleted_at = clock.now()
    expense.deleted_reason = data.reason
    expense.version += 1
    expense.updated_by_user_id = actor.user_id
    session.flush()
    _revision(session, expense, "delete", actor.user_id, before, stored, data.reason)
    involved = _involved_members(expense, before, stored)
    session.commit()
    notifier.notify(
        NotificationEvent("expense_deleted", actor.group_id, actor.user_id, expense.id, involved)
    )
