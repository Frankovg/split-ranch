"""docs/03 worked example end to end: running balance, suggestions and payments."""

from collections.abc import Callable
from datetime import UTC, datetime
from uuid import UUID

import pytest
from fastapi.testclient import TestClient
from httpx import Response
from sqlalchemy import event, select
from sqlalchemy.orm import Session

from split_ranch.core.ids import uuid7
from split_ranch.domain import (
    Balance,
    LedgerExpense,
    NetEntry,
    Share,
    Transfer,
    compute_balances,
    settle,
)
from split_ranch.models import History, Payment
from split_ranch.repositories import balance as brepo
from split_ranch.repositories import expenses as erepo
from split_ranch.repositories import groups as grepo
from split_ranch.repositories import payments as prepo
from tests.conftest import FrozenClock, TestUser
from tests.integration.helpers import House, add_expense, make_house, nets, ok, pay


@pytest.fixture
def march_house(
    client: TestClient, make_user: Callable[[str], TestUser], frozen_clock: FrozenClock
) -> House:
    frozen_clock.set(datetime(2026, 3, 5, 10, 0, tzinfo=UTC))
    house = make_house(client, make_user)
    m = house.members
    ok(
        client.put(
            house.url(f"/categories/{house.categories['Rent and Services']}/split-rule"),
            json={
                "split_type": "percentages",
                "shares": [
                    {"member_id": m["Juli"], "basis_points": 4000},
                    {"member_id": m["Franco"], "basis_points": 3000},
                    {"member_id": m["Ana"], "basis_points": 3000},
                ],
            },
            headers=house.h("Juli"),
        )
    )
    ok(
        client.put(
            house.url(f"/categories/{house.categories['Home']}/split-rule"),
            json={"split_type": "single", "shares": [{"member_id": m["Franco"]}]},
            headers=house.h("Juli"),
        )
    )
    return house


def _march_expenses(client: TestClient, house: House) -> dict[str, dict]:
    m = house.members
    e1 = add_expense(
        client,
        house,
        "Juli",
        amount=120000,
        payer="Juli",
        date="2026-03-01",
        category="Rent and Services",
    )
    e2 = add_expense(
        client,
        house,
        "Franco",
        amount=10000,
        payer="Franco",
        date="2026-03-02",
        category="Groceries",
    )
    e3 = add_expense(
        client, house, "Franco", amount=4000, payer="Franco", date="2026-03-03", category="Home"
    )
    e4 = add_expense(
        client,
        house,
        "Ana",
        amount=6000,
        payer="Ana",
        date="2026-03-04",
        category="Restaurants and bars",
        description="Cena",
        participants=[m["Juli"], m["Ana"]],
    )
    e5 = add_expense(
        client,
        house,
        "Ana",
        amount=3500,
        payer="Ana",
        date="2026-03-04",
        description="Gimnasio",
        split={"split_type": "personal"},
    )
    return {"E1": e1, "E2": e2, "E3": e3, "E4": e4, "E5": e5}


def _shares(expense: dict, house: House) -> dict[str, int]:
    names = {v: k for k, v in house.members.items()}
    return {names[s["member_id"]]: s["amount_cents"] for s in expense["shares"]}


def _names(house: House) -> dict[str, str]:
    return {v: k for k, v in house.members.items()}


def _balance(client: TestClient, house: House, who: str = "Juli") -> dict:
    return ok(client.get(house.url("/balance"), headers=house.h(who)))


def _suggestions(client: TestClient, house: House) -> list[tuple[str, str, int]]:
    names = _names(house)
    return [
        (names[s["from_member_id"]], names[s["to_member_id"]], s["amount_cents"])
        for s in _balance(client, house)["suggestions"]
    ]


def _if(who: str, house: House, version: int) -> dict[str, str]:
    return house.h(who, **{"If-Match": f'"{version}"'})


def test_group_example(client: TestClient, march_house: House) -> None:
    house = march_house
    e = _march_expenses(client, house)
    assert _shares(e["E1"], house) == {"Juli": 48000, "Franco": 36000, "Ana": 36000}
    assert e["E1"]["split_origin"] == "category"
    assert _shares(e["E2"], house) == {"Juli": 3334, "Franco": 3333, "Ana": 3333}
    assert e["E2"]["split_origin"] == "group_default"
    assert e["E2"]["participant_mode"] == "all"
    assert _shares(e["E3"], house) == {"Franco": 4000}
    assert _shares(e["E4"], house) == {"Juli": 3000, "Ana": 3000}
    assert e["E4"]["split_origin"] == "override"
    assert e["E5"]["split_type"] == "personal"

    # The personal expense is excluded; the nets sum to 0.
    assert nets(client, house) == {"Juli": 65666, "Franco": -29333, "Ana": -36333}
    assert _suggestions(client, house) == [("Ana", "Juli", 36333), ("Franco", "Juli", 29333)]


def test_payment_flow(client: TestClient, march_house: House) -> None:
    house = march_house
    _march_expenses(client, house)

    # CUJ 4: Franco records "sent"; the balance waits for Juli, the suggestion disappears.
    p = pay(client, house, "Franco", payer="Franco", to="Juli", amount=29333, note="Bizum")
    assert p["status"] == "sent" and p["version"] == 1 and p["method"] == "bizum"
    assert nets(client, house)["Franco"] == -29333
    franco = next(
        b for b in _balance(client, house)["balances"] if b["member_id"] == house.members["Franco"]
    )
    assert franco["pending_out_cents"] == 29333
    assert _suggestions(client, house) == [("Ana", "Juli", 36333)]

    # Only the receiver confirms, with If-Match.
    url = house.url(f"/payments/{p['id']}/confirm")
    assert client.post(url, headers=_if("Franco", house, 1)).status_code == 403
    assert client.post(url, headers=house.h("Juli")).status_code == 428
    assert client.post(url, headers=_if("Juli", house, 7)).status_code == 412
    done = ok(client.post(url, headers=_if("Juli", house, 1)))
    assert done["status"] == "confirmed"
    assert done["confirmed_by_user_id"] == str(house.users["Juli"].id)
    assert nets(client, house) == {"Juli": 36333, "Franco": 0, "Ana": -36333}

    # A confirmed payment cannot change state again.
    r = client.post(house.url(f"/payments/{p['id']}/cancel"), headers=_if("Franco", house, 2))
    assert r.status_code == 409 and r.json()["code"] == "payment_state_changed"

    # CUJ 5: dispute, then the payer cancels and records again.
    p2 = pay(client, house, "Ana", payer="Ana", to="Juli", amount=36333)
    dispute = house.url(f"/payments/{p2['id']}/dispute")
    assert client.post(dispute, json={}, headers=_if("Juli", house, 1)).status_code == 422
    disputed = ok(client.post(dispute, json={"note": "No me llegó"}, headers=_if("Juli", house, 1)))
    assert disputed["status"] == "disputed"
    assert _suggestions(client, house) == [("Ana", "Juli", 36333)]
    ok(client.post(house.url(f"/payments/{p2['id']}/cancel"), headers=_if("Ana", house, 2)))
    # The receiver records cash received directly as confirmed.
    cash = pay(client, house, "Juli", payer="Ana", to="Juli", amount=36333, method="cash")
    assert cash["status"] == "confirmed" and cash["method"] == "cash"
    assert nets(client, house) == {"Juli": 0, "Franco": 0, "Ana": 0}
    assert _suggestions(client, house) == []

    listed = ok(client.get(house.url("/payments?status=cancelled"), headers=house.h("Franco")))
    assert [x["id"] for x in listed["items"]] == [p2["id"]]
    every = ok(client.get(house.url("/payments"), headers=house.h("Franco")))["items"]
    assert {x["id"] for x in every} == {cash["id"], p2["id"], p["id"]}


def test_group_without_payment_confirmation(
    client: TestClient, march_house: House, db_session: Session
) -> None:
    house = march_house
    _march_expenses(client, house)
    group = ok(client.get(house.url(), headers=house.h("Ana")))
    assert group["require_payment_confirmation"] is True
    # Pending before the switch: it stays waiting for the receiver.
    pending = pay(client, house, "Ana", payer="Ana", to="Juli", amount=1000)
    assert pending["status"] == "sent"

    # Any member can turn it off; the change is in the group history.
    updated = ok(
        client.patch(
            house.url(), json={"require_payment_confirmation": False}, headers=house.h("Franco")
        )
    )
    assert updated["require_payment_confirmation"] is False
    diffs = db_session.scalars(
        select(History.after).where(
            History.group_id == UUID(house.id),
            History.entity == "group",
            History.action == "update",
        )
    ).all()
    assert {"require_payment_confirmation": {"before": True, "after": False}} in diffs

    # The payer's payment is confirmed at once and counts in the balance.
    p = pay(client, house, "Franco", payer="Franco", to="Juli", amount=29333)
    assert p["status"] == "confirmed"
    assert p["confirmed_by_user_id"] == str(house.users["Franco"].id)
    assert p["confirmed_at"] is not None
    assert nets(client, house)["Franco"] == 0
    # Nothing left to confirm, so confirming it again is a state conflict.
    r = client.post(house.url(f"/payments/{p['id']}/confirm"), headers=_if("Juli", house, 1))
    assert r.status_code == 409 and r.json()["code"] == "payment_state_changed"
    # The payment sent before the switch can still be confirmed by its receiver.
    done = ok(
        client.post(house.url(f"/payments/{pending['id']}/confirm"), headers=_if("Juli", house, 1))
    )
    assert done["status"] == "confirmed"

    # Turned back on: payments wait for the receiver again.
    ok(
        client.patch(
            house.url(), json={"require_payment_confirmation": True}, headers=house.h("Ana")
        )
    )
    again = pay(client, house, "Ana", payer="Ana", to="Juli", amount=100)
    assert again["status"] == "sent"


def test_locked_group_refuses_expense_and_payment_writes(
    client: TestClient, march_house: House, db_session: Session
) -> None:
    house = march_house
    e = _march_expenses(client, house)
    assert ok(client.get(house.url(), headers=house.h("Ana")))["locked"] is False
    retried_id = str(uuid7())
    add_expense(client, house, "Ana", amount=500, payer="Ana", date="2026-03-05", id=retried_id)
    pending = pay(client, house, "Ana", payer="Ana", to="Juli", amount=1000)
    balance_before = ok(client.get(house.url("/balance"), headers=house.h("Ana")))

    # Any member can lock it; the change is in the group history.
    locked = ok(client.patch(house.url(), json={"locked": True}, headers=house.h("Franco")))
    assert locked["locked"] is True
    diffs = db_session.scalars(
        select(History.after).where(
            History.group_id == UUID(house.id),
            History.entity == "group",
            History.action == "update",
        )
    ).all()
    assert {"locked": {"before": False, "after": True}} in diffs

    def refused(r: Response) -> None:
        assert r.status_code == 409, r.text
        assert r.json()["code"] == "group_locked"

    # Expenses: no create, edit or delete.
    refused(
        client.post(
            house.url("/expenses"),
            json={
                "amount_cents": 100,
                "description": "Pan",
                "payer_member_id": house.members["Ana"],
                "expense_date": "2026-03-05",
            },
            headers=house.h("Ana"),
        )
    )
    e1_url = house.url(f"/expenses/{e['E1']['id']}")
    refused(client.patch(e1_url, json={"amount_cents": 1}, headers=_if("Juli", house, 1)))
    refused(client.delete(e1_url, headers=_if("Juli", house, 1)))
    # Payments: no new one and no confirm, dispute or cancel.
    pay(client, house, "Franco", payer="Franco", to="Juli", amount=100, expect=409)
    pending_url = house.url(f"/payments/{pending['id']}")
    refused(client.post(f"{pending_url}/confirm", json={}, headers=_if("Juli", house, 1)))
    refused(
        client.post(f"{pending_url}/dispute", json={"note": "No"}, headers=_if("Juli", house, 1))
    )
    refused(client.post(f"{pending_url}/cancel", json={}, headers=_if("Ana", house, 1)))
    # A retry of an expense created before the lock still gets the stored one back.
    add_expense(
        client, house, "Ana", amount=500, payer="Ana", date="2026-03-05", id=retried_id, expect=200
    )

    # Reading still works and nothing moved.
    assert ok(client.get(house.url("/balance"), headers=house.h("Ana"))) == balance_before
    assert ok(client.get(e1_url, headers=house.h("Ana")))["amount_cents"] == 120000
    assert ok(client.get(pending_url, headers=house.h("Ana")))["status"] == "sent"

    # Unlocked: writes work again.
    ok(client.patch(house.url(), json={"locked": False}, headers=house.h("Ana")))
    ok(client.post(f"{pending_url}/confirm", json={}, headers=_if("Juli", house, 1)))


def test_payment_rules(client: TestClient, march_house: House) -> None:
    house = march_house
    m = house.members
    # A third member cannot record someone else's payment.
    r = client.post(
        house.url("/payments"),
        json={
            "id": "0193a7c2-0000-7000-8000-00000000aaaa",
            "from_member_id": m["Franco"],
            "to_member_id": m["Juli"],
            "amount_cents": 100,
            "method": "cash",
        },
        headers=house.h("Ana"),
    )
    assert r.status_code == 403
    r = client.post(
        house.url("/payments"),
        json={
            "id": "0193a7c2-0000-7000-8000-00000000aaab",
            "from_member_id": m["Ana"],
            "to_member_id": m["Ana"],
            "amount_cents": 100,
            "method": "cash",
        },
        headers=house.h("Ana"),
    )
    assert r.status_code == 422
    # The method is required and must be one of the known ones.
    pay(client, house, "Ana", payer="Ana", to="Juli", amount=100, method=None, expect=422)
    pay(client, house, "Ana", payer="Ana", to="Juli", amount=100, method="paypal", expect=422)

    # Idempotent create: same id and payload -> 200; different payload -> 409.
    body = {
        "id": "0193a7c2-0000-7000-8000-00000000aaac",
        "from_member_id": m["Ana"],
        "to_member_id": m["Juli"],
        "amount_cents": 500,
        "method": "bank_transfer",
    }
    first = ok(client.post(house.url("/payments"), json=body, headers=house.h("Ana")), 201)
    again = ok(client.post(house.url("/payments"), json=body, headers=house.h("Ana")), 200)
    assert again == first
    r = client.post(
        house.url("/payments"), json={**body, "amount_cents": 501}, headers=house.h("Ana")
    )
    assert r.status_code == 409 and r.json()["code"] == "id_conflict"
    r = client.post(house.url("/payments"), json={**body, "method": "cash"}, headers=house.h("Ana"))
    assert r.status_code == 409 and r.json()["code"] == "id_conflict"


def test_editing_old_expense_moves_balance(client: TestClient, march_house: House) -> None:
    house = march_house
    e = _march_expenses(client, house)
    pay(client, house, "Juli", payer="Franco", to="Juli", amount=29333)
    assert nets(client, house)["Franco"] == 0
    # CUJ 6: Groceries was 130,00 €, not 100,00 €. Any member fixes it in place; the
    # equal split over the same members is re-allocated.
    updated = ok(
        client.patch(
            house.url(f"/expenses/{e['E2']['id']}"),
            json={"amount_cents": 13000},
            headers=_if("Ana", house, 1),
        )
    )
    assert _shares(updated, house) == {"Juli": 4334, "Franco": 4333, "Ana": 4333}
    assert updated["split_origin"] == "group_default"
    assert updated["updated_by_user_id"] == str(house.users["Ana"].id)
    # Franco paid 30,00 € more and owes 10,00 € more: +20,00 €.
    assert nets(client, house) == {"Juli": 35333, "Franco": 2000, "Ana": -37333}


def _domain_balance(db_session: Session, house: House) -> tuple[list[Balance], list[Transfer]]:
    """The balance as the domain computes it from every row (the pre-P2 algorithm)."""
    gid = UUID(house.id)
    order = [str(m.id) for m in grepo.list_members(db_session, gid)]
    shares = erepo.all_shares(db_session, gid)
    rows = [
        LedgerExpense(
            str(e.payer_member_id),
            e.amount_cents,
            [Share(str(s.member_id), s.amount_cents) for s in shares.get(e.id, [])],
            personal=e.split_type == "personal",
        )
        for e in erepo.live_expenses(db_session, gid)
    ]

    def payment(p: Payment) -> LedgerExpense:
        return LedgerExpense(
            str(p.from_member_id), p.amount_cents, [Share(str(p.to_member_id), p.amount_cents)]
        )

    rows += [payment(p) for p in prepo.payments_with_status(db_session, gid, ["confirmed"])]
    sent = [payment(p) for p in prepo.payments_with_status(db_session, gid, ["sent"])]
    projected = compute_balances(order, rows + sent)
    return compute_balances(order, rows), settle([NetEntry(b.id, b.net_cents) for b in projected])


def test_sql_balance_matches_the_domain(
    client: TestClient, march_house: House, db_session: Session
) -> None:
    """P2: the totals summed in SQL equal `compute_balances` over the same rows."""
    house = march_house
    e = _march_expenses(client, house)
    gone = add_expense(client, house, "Juli", amount=99999, payer="Juli", date="2026-03-05")
    ok(
        client.delete(
            house.url(f"/expenses/{gone['id']}"), headers=_if("Juli", house, gone["version"])
        ),
        204,
    )
    pay(client, house, "Juli", payer="Franco", to="Juli", amount=10000)  # confirmed (cash)
    pay(client, house, "Ana", payer="Ana", to="Juli", amount=5000)  # sent
    disputed = pay(client, house, "Franco", payer="Franco", to="Ana", amount=700)
    ok(
        client.post(
            house.url(f"/payments/{disputed['id']}/dispute"),
            json={"note": "No"},
            headers=_if("Ana", house, 1),
        )
    )
    cancelled = pay(client, house, "Ana", payer="Ana", to="Franco", amount=300)
    ok(client.post(house.url(f"/payments/{cancelled['id']}/cancel"), headers=_if("Ana", house, 1)))
    assert e["E5"]["split_type"] == "personal"

    body = _balance(client, house)
    balances, transfers = _domain_balance(db_session, house)
    assert [
        (b["member_id"], b["paid_cents"], b["owed_cents"], b["net_cents"]) for b in body["balances"]
    ] == [(b.id, b.paid_cents, b.owed_cents, b.net_cents) for b in balances]
    assert [
        (s["from_member_id"], s["to_member_id"], s["amount_cents"]) for s in body["suggestions"]
    ] == [(t.from_id, t.to_id, t.amount_cents) for t in transfers]
    assert sum(b["net_cents"] for b in body["balances"]) == 0


def _count_balance_queries(client: TestClient, house: House, db_session: Session) -> int:
    statements: list[str] = []

    def count(*args: object) -> None:
        statements.append(str(args[2]))

    conn = db_session.connection()
    event.listen(conn, "before_cursor_execute", count)
    try:
        _balance(client, house)
    finally:
        event.remove(conn, "before_cursor_execute", count)
    return len(statements)


def test_balance_reads_one_row_per_member(
    client: TestClient, march_house: House, db_session: Session
) -> None:
    """P2: more expenses do not mean more rows or queries; the totals come summed."""
    house = march_house
    add_expense(client, house, "Juli", amount=300, payer="Juli", date="2026-03-01")
    before = _count_balance_queries(client, house, db_session)
    for day in range(2, 8):
        add_expense(client, house, "Ana", amount=300, payer="Ana", date=f"2026-03-0{day}")
    assert _count_balance_queries(client, house, db_session) == before
    totals = brepo.paid_and_owed(db_session, UUID(house.id))
    assert len(totals) == 3
    assert totals[UUID(house.members["Ana"])] == (1800, 700)
