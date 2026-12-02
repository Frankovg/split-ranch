"""Typed revision snapshots: stored JSON from older versions must still validate."""

import uuid

from split_ranch.schemas.expenses import ExpenseSnapshotRead


def test_snapshot_ignores_removed_fields_and_defaults_missing_ones() -> None:
    member = str(uuid.uuid4())
    stored = {
        "id": str(uuid.uuid4()),
        # Fields written by snapshots before periods were removed.
        "period_id": str(uuid.uuid4()),
        "status": "live",
        "amount_cents": 1000,
        "description": "Fruta",
        "payer_member_id": member,
        "expense_date": "2026-03-03",
        "split_type": "equal",
        "split_origin": "group_default",
        "participant_mode": "everyone",
        "rule_fallback": False,
        "source": "manual",
        "version": 1,
        "shares": [{"member_id": member, "amount_cents": 1000}],
    }
    snapshot = ExpenseSnapshotRead.model_validate(stored)
    assert snapshot.notes is None and snapshot.category_id is None
    assert snapshot.expense_date.isoformat() == "2026-03-03"
    assert "period_id" not in snapshot.model_dump()
