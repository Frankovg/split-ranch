"""Typed tools over the use cases, always scoped by the caller's group. None of them writes:
`propose_expense` only previews the split and sends a card the user confirms in the app.

Every input is validated with the tool's Pydantic model (unknown fields refused); identity
is never an input: the runtime passes the `GroupActor` of the request. Totals come from
the use cases, never from the model's arithmetic. Each call runs in its own short DB
session (the request's one is closed before the stream starts).
"""

import uuid
from collections.abc import Callable
from dataclasses import dataclass, field
from typing import Any, Literal

from pydantic import BaseModel, Field, ValidationError
from sqlalchemy.orm import Session, sessionmaker

from split_ranch.assistant import protocol
from split_ranch.assistant.context import GroupContext
from split_ranch.core.errors import AppError
from split_ranch.domain import DomainError
from split_ranch.repositories.expenses import ExpenseFilters
from split_ranch.schemas.common import AmountCents, Day, Id, NonBlank, StrictModel
from split_ranch.schemas.expenses import ExpensePreviewIn, ExpenseRead
from split_ranch.schemas.split import SplitSpec, spec_to_json
from split_ranch.use_cases import balance, expenses
from split_ranch.use_cases.common import current_group, require_unlocked
from split_ranch.use_cases.split_resolution import ResolvedShare, spec_from_stored

SEARCH_LIMIT_MAX = 50


@dataclass
class ToolOutcome:
    """What goes back to the model (`result`) and what is streamed to the app (`parts`)."""

    result: dict[str, Any]
    is_error: bool = False
    parts: list[protocol.Chunk] = field(default_factory=list)


class _Filters(StrictModel):
    date_from: Day | None = Field(default=None, description="First day, inclusive (YYYY-MM-DD)")
    date_to: Day | None = Field(default=None, description="Last day, inclusive (YYYY-MM-DD)")
    category_id: Id | None = Field(default=None, description="A category id from the context")
    payer_member_id: Id | None = Field(default=None, description="Who paid (member id)")
    q: str | None = Field(
        default=None, min_length=1, max_length=100, description="Text in the description"
    )

    def filters(self) -> ExpenseFilters:
        return ExpenseFilters(
            date_from=self.date_from,
            date_to=self.date_to,
            category_id=self.category_id,
            payer_member_id=self.payer_member_id,
            q=self.q,
        )


class SearchExpensesIn(_Filters):
    limit: int = Field(default=20, ge=1, le=SEARCH_LIMIT_MAX)


class GetExpenseIn(StrictModel):
    expense_id: Id


class SpendingSummaryIn(_Filters):
    mine: bool = Field(
        default=False,
        description="true: only the user's own share of each expense (personal ones too); "
        "false: full amounts of the group's shared expenses",
    )
    group_by: Literal["category", "payer", "month"]
    chart_title: str = Field(
        min_length=1, max_length=60, description="Short chart title in the reply language"
    )


class GetBalanceIn(StrictModel):
    pass


class ProposeExpenseIn(StrictModel):
    description: NonBlank = Field(max_length=140, description="Short description, as said")
    amount_cents: AmountCents
    expense_date: Day = Field(description="Day of the expense (YYYY-MM-DD)")
    payer_member_id: Id = Field(description="Who paid (member id)")
    category_id: Id | None = Field(default=None, description="A category id from the context")
    split: SplitSpec | None = Field(
        default=None,
        description="Only when the user says how to split it: omit it to use the category's "
        "or the group's rule. Examples: half each = equal with both members; one member "
        "owes all of it = single; an expense of the payer alone = personal.",
    )
    replaces_proposal_id: Id | None = Field(
        default=None,
        description="When this corrects an earlier proposal, its proposal_id: the app "
        "withdraws that card so only the corrected one can be confirmed.",
    )


def _expense(ctx: GroupContext, e: ExpenseRead, *, notes: bool = False) -> dict[str, Any]:
    out: dict[str, Any] = {
        "id": str(e.id),
        "date": e.expense_date.isoformat(),
        "description": e.description,
        "amount_cents": e.amount_cents,
        "category": ctx.category_name(e.category_id),
        "payer": ctx.member_name(e.payer_member_id),
        "split_type": e.split_type,
        "shares": [
            {"member": ctx.member_name(s.member_id), "cents": s.amount_cents} for s in e.shares
        ],
    }
    if notes:
        out["notes"] = e.notes
    return out


def search_expenses(session: Session, ctx: GroupContext, args: SearchExpensesIn) -> ToolOutcome:
    items, next_cursor = expenses.list_expenses(
        session, ctx.actor, args.filters(), limit=args.limit
    )
    return ToolOutcome(
        {"expenses": [_expense(ctx, e) for e in items], "has_more": next_cursor is not None}
    )


def get_expense(session: Session, ctx: GroupContext, args: GetExpenseIn) -> ToolOutcome:
    e = expenses.get_expense(session, ctx.actor, args.expense_id)
    if e.deleted_at is not None:
        return ToolOutcome({"error": "not_found"}, is_error=True)
    return ToolOutcome(_expense(ctx, e, notes=True))


def _period(args: _Filters) -> dict[str, str]:
    out: dict[str, str] = {}
    if args.date_from is not None:
        out["from"] = args.date_from.isoformat()
    if args.date_to is not None:
        out["to"] = args.date_to.isoformat()
    return out


def spending_summary(session: Session, ctx: GroupContext, args: SpendingSummaryIn) -> ToolOutcome:
    summary = expenses.get_summary(session, ctx.actor, args.filters(), mine=args.mine)
    # (key, label, cents); an empty label is "no category" for the app to name.
    groups: list[tuple[str, str, int]]
    if args.group_by == "category":
        groups = [
            (
                str(c.category_id) if c.category_id else "uncategorized",
                ctx.category_name(c.category_id) or "",
                c.total_cents,
            )
            for c in summary.by_category
        ]
    elif args.group_by == "payer":
        groups = [
            (str(p.member_id), ctx.member_name(p.member_id) or "", p.total_cents)
            for p in summary.by_payer
        ]
    else:
        groups = [(m.month, m.month, m.total_cents) for m in summary.by_month]
    groups = [g for g in groups if g[2] > 0]
    result = {
        "count": summary.count,
        "total_cents": summary.total_cents,
        "groups": [{"key": k, "label": label, "cents": c} for k, label, c in groups],
    }
    parts: list[protocol.Chunk] = []
    # The app draws no pie for a single slice (always 100%, nothing the total does not say),
    # so the model states the total in its text then. The part is still sent: it keeps the
    # checked totals in the conversation the app sends back (see `messages.py`).
    result["chart_shown"] = len(groups) >= 2
    if groups:
        chart = {
            "kind": "pie",
            "title": args.chart_title,
            **_period(args),
            "totalCents": summary.total_cents,
            "slices": [{"key": k, "label": label, "cents": c} for k, label, c in groups],
        }
        parts.append(protocol.data("chart", chart, part_id=str(uuid.uuid4())))
    return ToolOutcome(result, parts=parts)


def get_balance(session: Session, ctx: GroupContext, _: GetBalanceIn) -> ToolOutcome:
    b = balance.get_balance(session, ctx.actor)
    return ToolOutcome(
        {
            "balances": [
                {
                    "member": ctx.member_name(x.member_id),
                    "paid_cents": x.paid_cents,
                    "owed_cents": x.owed_cents,
                    # Positive: the group owes them; negative: they owe the group.
                    "net_cents": x.net_cents,
                    "pending_payments_out_cents": x.pending_out_cents,
                    "pending_payments_in_cents": x.pending_in_cents,
                }
                for x in b.balances
            ],
            "suggested_payments": [
                {
                    "from": ctx.member_name(s.from_member_id),
                    "to": ctx.member_name(s.to_member_id),
                    "cents": s.amount_cents,
                }
                for s in b.suggestions
            ],
        }
    )


def propose_expense(session: Session, ctx: GroupContext, args: ProposeExpenseIn) -> ToolOutcome:
    require_unlocked(current_group(session, ctx.actor))
    preview = expenses.preview_split(
        session,
        ctx.actor,
        ExpensePreviewIn(
            amount_cents=args.amount_cents,
            category_id=args.category_id,
            payer_member_id=args.payer_member_id,
            expense_date=args.expense_date,
            split=args.split,
        ),
    )
    # The resolved split as an explicit spec: what is saved is what the card showed, even if
    # the group's rule changes before the user confirms.
    spec = spec_from_stored(
        preview.split_type,
        [
            ResolvedShare(s.member_id, s.amount_cents, s.weight, s.basis_points, s.exact_cents)
            for s in preview.shares
        ],
    )
    proposal_id = str(uuid.uuid4())
    proposal = {
        # Reused as the expense id by POST /expenses: confirming twice saves it once.
        "id": proposal_id,
        "description": args.description,
        "amountCents": args.amount_cents,
        "expenseDate": args.expense_date.isoformat(),
        "payerMemberId": str(args.payer_member_id),
        "categoryId": str(args.category_id) if args.category_id else None,
        "split": spec_to_json(spec),
        "shares": [{"memberId": str(s.member_id), "cents": s.amount_cents} for s in preview.shares],
        "source": ctx.source,
        # The card this one corrects: the app withdraws it (if it was not saved yet).
        "replaces": str(args.replaces_proposal_id) if args.replaces_proposal_id else None,
    }
    return ToolOutcome(
        {
            "proposal_shown": True,
            "proposal_id": proposal_id,
            "saved": False,
            "split_type": preview.split_type,
            "split_origin": preview.split_origin,
            "shares": [
                {"member": ctx.member_name(s.member_id), "cents": s.amount_cents}
                for s in preview.shares
            ],
        },
        parts=[protocol.data("expense-proposal", proposal, part_id=proposal_id)],
    )


@dataclass(frozen=True)
class Tool:
    name: str
    description: str
    model: type[BaseModel]
    run: Callable[[Session, GroupContext, Any], ToolOutcome]

    def definition(self) -> dict[str, Any]:
        schema = self.model.model_json_schema()
        schema.pop("title", None)
        return {"name": self.name, "description": self.description, "input_schema": schema}


TOOLS: dict[str, Tool] = {
    t.name: t
    for t in (
        Tool(
            "search_expenses",
            "List the group's expenses matching the filters, newest first (at most "
            f"{SEARCH_LIMIT_MAX}). Use it to find or explain specific expenses.",
            SearchExpensesIn,
            search_expenses,
        ),
        Tool(
            "get_expense",
            "One expense with its notes and how it was split.",
            GetExpenseIn,
            get_expense,
        ),
        Tool(
            "spending_summary",
            "Exact spending totals for a period, grouped by category, payer or month. When "
            "there are two groups or more the app shows them as a pie chart under your "
            "answer (chart_shown in the result); with one group there is no chart.",
            SpendingSummaryIn,
            spending_summary,
        ),
        Tool(
            "get_balance",
            "The group's current balance per member and the suggested payments to settle it.",
            GetBalanceIn,
            get_balance,
        ),
        Tool(
            "propose_expense",
            "Prepare a new expense for the user to confirm: the app shows it as a card under "
            "your answer with how it is split, and nothing is saved until the user taps "
            "Confirm. Returns the resolved shares.",
            ProposeExpenseIn,
            propose_expense,
        ),
    )
}

# Sorted and fixed: the tool list is part of the cached prompt prefix.
TOOL_DEFINITIONS: list[dict[str, Any]] = [TOOLS[name].definition() for name in sorted(TOOLS)]


def run_tool(
    session_factory: sessionmaker[Session],
    ctx: GroupContext,
    name: str,
    raw_input: object,
) -> ToolOutcome:
    """Validate and run one tool call in its own session (blocking: call it in a thread)."""
    tool = TOOLS.get(name)
    if tool is None:
        return ToolOutcome({"error": "unknown_tool"}, is_error=True)
    try:
        args = tool.model.model_validate(raw_input)
    except ValidationError as exc:
        errors = [
            {"loc": [str(x) for x in e["loc"]], "msg": e["msg"]}
            for e in exc.errors(include_url=False)
        ]
        return ToolOutcome({"error": "invalid_input", "details": errors}, is_error=True)
    with session_factory() as session:
        try:
            return tool.run(session, ctx, args)
        except AppError as exc:
            return ToolOutcome({"error": exc.code, "detail": exc.detail}, is_error=True)
        except DomainError as exc:
            return ToolOutcome({"error": exc.code, "detail": exc.message}, is_error=True)
