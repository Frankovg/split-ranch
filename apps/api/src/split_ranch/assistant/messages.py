"""The `/assistant/messages` body (what `useChat` sends) and its conversion to model turns.

Unlike the strict REST schemas, unknown fields are ignored: the AI SDK may add some
between versions. Only text parts are kept, plus a short note per expense proposal the
assistant showed (so "no, eran 50" can correct it) and per chart (the checked totals behind
its earlier figures); every other data or tool part sent back
by the app is dropped. Nothing here is trusted: a note is only context for the model, and a
corrected proposal goes through `propose_expense` and its validation again.
"""

import json
from datetime import date
from typing import Any, Literal
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field, ValidationError

from split_ranch.core.errors import Unprocessable

# Messages kept from the end of the conversation.
MAX_MESSAGES = 20
MAX_USER_CHARS = 2000
# The app sends back our own answers; anything longer is cut, not refused.
MAX_ASSISTANT_CHARS = 8000
# A chart part with more slices is not turned into a note.
MAX_CHART_SLICES = 50


class _Lenient(BaseModel):
    model_config = ConfigDict(extra="ignore")


class UIMessagePart(_Lenient):
    type: str = Field(max_length=64)
    text: str | None = Field(default=None, max_length=20_000)
    data: Any = None


class UIMessageIn(_Lenient):
    id: str | None = Field(default=None, max_length=128)
    role: Literal["system", "user", "assistant"]
    parts: list[UIMessagePart] = Field(default_factory=list, max_length=100)


class AssistantMessagesIn(_Lenient):
    id: str | None = Field(default=None, max_length=128)
    messages: list[UIMessageIn] = Field(min_length=1, max_length=200)
    trigger: str | None = Field(default=None, max_length=64)
    message_id: str | None = Field(default=None, alias="messageId", max_length=128)
    source: Literal["ai_text", "ai_voice"] = "ai_text"
    locale: Literal["es", "en"] = "es"


class _ProposalShare(_Lenient):
    member_id: UUID = Field(alias="memberId")
    cents: int = Field(ge=0, le=100_000_000)


class _Proposal(_Lenient):
    """The fields of a `data-expense-proposal` part the model needs to correct it."""

    id: UUID
    description: str = Field(max_length=140)
    amount_cents: int = Field(alias="amountCents", ge=1, le=100_000_000)
    expense_date: date = Field(alias="expenseDate")
    payer_member_id: UUID = Field(alias="payerMemberId")
    category_id: UUID | None = Field(default=None, alias="categoryId")
    shares: list[_ProposalShare] = Field(default_factory=list, max_length=100)


def _proposal_note(data: Any) -> str:
    """One line for an expense proposal card, or "" when the part is not a valid one."""
    try:
        p = _Proposal.model_validate(data)
    except ValidationError:
        return ""
    note = {
        "proposal_id": str(p.id),
        "description": p.description,
        "amount_cents": p.amount_cents,
        "expense_date": p.expense_date.isoformat(),
        "payer_member_id": str(p.payer_member_id),
        "category_id": str(p.category_id) if p.category_id else None,
        "shares": [{"member_id": str(s.member_id), "cents": s.cents} for s in p.shares],
    }
    return "[Expense proposal shown as a card: " + json.dumps(note, ensure_ascii=False) + "]"


class _ChartSlice(_Lenient):
    label: str = Field(max_length=200)
    cents: int = Field(ge=0, le=10**12)


class _Chart(_Lenient):
    """The fields of a `data-chart` part: the totals spending_summary returned."""

    title: str = Field(max_length=60)
    date_from: date | None = Field(default=None, alias="from")
    date_to: date | None = Field(default=None, alias="to")
    total_cents: int = Field(alias="totalCents", ge=0, le=10**12)
    slices: list[_ChartSlice] = Field(default_factory=list, max_length=MAX_CHART_SLICES)


def _chart_note(data: Any) -> str:
    """One line with the totals of a chart part, or "" when the part is not a valid one.

    Without it the model sees its earlier figures with nothing behind them (tool results are
    not kept), and may doubt them or "correct" itself in the next turn.
    """
    try:
        c = _Chart.model_validate(data)
    except ValidationError:
        return ""
    note = {
        "title": c.title,
        "from": c.date_from.isoformat() if c.date_from else None,
        "to": c.date_to.isoformat() if c.date_to else None,
        "total_cents": c.total_cents,
        # An empty label is "no category".
        "groups": [{"label": s.label, "cents": s.cents} for s in c.slices],
    }
    return "[Chart shown: " + json.dumps(note, ensure_ascii=False) + "]"


def _text(message: UIMessageIn) -> str:
    chunks: list[str] = []
    for part in message.parts:
        if part.type == "text":
            chunks.append(part.text or "")
        elif part.type == "data-expense-proposal" and message.role == "assistant":
            note = _proposal_note(part.data)
            if note:
                chunks.append(f"\n{note}\n")
        elif part.type == "data-chart" and message.role == "assistant":
            note = _chart_note(part.data)
            if note:
                chunks.append(f"\n{note}\n")
    return "".join(chunks).strip()


def to_model_messages(messages: list[UIMessageIn]) -> list[dict[str, Any]]:
    """Text-only turns for the model: the last `MAX_MESSAGES`, alternating roles,
    starting and ending with the user.

    Raises `422 invalid_request` when the user's text is too long or nothing is left to
    answer.
    """
    turns: list[dict[str, Any]] = []
    for message in messages[-MAX_MESSAGES:]:
        if message.role == "system":
            # Only the server writes instructions.
            continue
        text = _text(message)
        if not text:
            continue
        if message.role == "user" and len(text) > MAX_USER_CHARS:
            raise Unprocessable("Message too long", code="invalid_request")
        if message.role == "assistant":
            text = text[:MAX_ASSISTANT_CHARS]
        if turns and turns[-1]["role"] == message.role:
            turns[-1]["content"] += "\n\n" + text
        else:
            turns.append({"role": message.role, "content": text})
    while turns and turns[0]["role"] != "user":
        turns.pop(0)
    if not turns or turns[-1]["role"] != "user":
        raise Unprocessable("Nothing to answer", code="invalid_request")
    return [{"role": t["role"], "content": [{"type": "text", "text": t["content"]}]} for t in turns]
